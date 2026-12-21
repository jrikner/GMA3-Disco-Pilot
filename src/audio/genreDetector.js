import * as tf from '@tensorflow/tfjs'
import { getAppAssetUrl } from '../utils/appAssetUrl.js'
import { APP_GENRES, buildGenreScoreMap, mapDiscogsLabelToGenre } from './genreTaxonomy.js'

const ANALYSIS_INTERVAL_MS = 5000
const MODEL_SAMPLE_RATE = 16000
const MODEL_WINDOW_SECONDS = 30
const MODEL_WINDOW_SAMPLES = MODEL_SAMPLE_RATE * MODEL_WINDOW_SECONDS
const MODEL_FRAME_SIZE = 512
const MODEL_HOP_SIZE = 256
const MAEST_PATCH_FRAMES = 1876
const MAEST_BANDS = 96
// MAEST was trained on mel bands standardised as (x - mean) / (2 * std) with these
// dataset statistics; the graph does not include the step, so it is done here.
const MAEST_INPUT_MEAN = 2.06755686098554
const MAEST_INPUT_STD = 1.268292820667291
const ANALYSIS_CHUNK_SIZE = 4096
const PATCH_COOPERATIVE_YIELD_MS = 12
const HYSTERESIS_WINDOWS = 2
const SCORE_SMOOTHING_ALPHA = 0.35
const CONTEXT_BOOST = 1.2
const CURRENT_GENRE_STICKINESS = 0.08
const CANDIDATE_GENRE_STICKINESS = 0.05
const MIN_CONFIDENCE = 0.18
const MIN_MARGIN = 0.035
const PROVISIONAL_MIN_SECONDS = 10 // a first, provisional verdict from this much audio, looped to fill the window
const MAX_RETRY_SKIP_WINDOWS = 11 // after repeated failures, retry at least once a minute
const DEFAULT_LABELS_URL = getAppAssetUrl('models/discogs_519labels.txt')
const DEFAULT_METADATA_URL = getAppAssetUrl('models/maest-30s-pw/metadata.json')
const DEFAULT_GRAPH_URL = getAppAssetUrl('models/maest-30s-pw/model.json')
const ESSENTIA_WASM_MODULE_URL = getAppAssetUrl('models/essentia-wasm.es.js')
const ESSENTIA_WASM_BINARY_URL = getAppAssetUrl('models/essentia-wasm.module.wasm')
const ESSENTIA_CORE_MODULE_URL = getAppAssetUrl('models/essentia.js-core.es.js')
const GENRE_BUFFER_WORKLET_URL = getAppAssetUrl('worklets/genre-buffer-processor.js')

let callback = null
let detectorStatus = {
  mode: 'maest',
  reason: 'initializing',
  detail: 'Genre detector is initializing.',
}

let runtime = null
let graphModel = null
let modelLabels = []
let modelInputName = 'melspectrogram'
let modelOutputName = null
let modelBackend = 'unknown'
let currentSampleRate = 44100
let audioRingBuffer = null
let audioRingCapacity = 0
let audioRingWriteIndex = 0
let audioRingLength = 0
let analysisInterval = null
let streamGeneration = 0
let isAnalysisRunning = false
let currentGenre = 'unknown'
let candidateGenre = null
let candidateCount = 0
let smoothedScores = Object.fromEntries(APP_GENRES.map((genre) => [genre, 1 / APP_GENRES.length]))
let contextWeights = {}
let processorNode = null
let processorMessagePort = null
let loadPromise = null
let predictWindow = (samples) => predictMaest(samples)
let logitsTap = null
let failureCount = 0
let windowsToSkip = 0
const loadedWorkletContexts = new WeakSet()

// CPU inference on the renderer can stall controls and effect timers for
// tens of seconds. Re-enable it only behind a separate inference worker.
async function ensureTfBackend() {
  try {
    if (!await tf.setBackend('webgl')) return false
    await tf.ready()
    modelBackend = tf.getBackend()
    return modelBackend === 'webgl'
  } catch {
    return false
  }
}

function normalizeTensorName(name) {
  const value = String(name || '').trim()
  return value.replace(/:\d+$/, '')
}

async function runGraphModel(model, inputs, outputName = undefined) {
  if (typeof model?.execute === 'function') {
    try {
      return outputName == null ? model.execute(inputs) : model.execute(inputs, outputName)
    } catch (error) {
      if (typeof model?.executeAsync !== 'function') {
        throw error
      }
    }
  }

  if (typeof model?.executeAsync === 'function') {
    return outputName == null ? model.executeAsync(inputs) : model.executeAsync(inputs, outputName)
  }

  throw new Error('Loaded TensorFlow.js graph model does not expose execute() or executeAsync().')
}

function listUniqueTensorNames(values = []) {
  return [...new Set(values.map((value) => normalizeTensorName(value)).filter(Boolean))]
}

function getModelInputCandidates(model) {
  return listUniqueTensorNames([
    model?.inputs?.[0]?.name,
    ...(Array.isArray(model?.inputNodes) ? model.inputNodes : []),
    ...(Array.isArray(model?.executor?.graph?.inputs) ? model.executor.graph.inputs.map((entry) => entry?.name) : []),
    'melspectrogram',
  ])
}

function getModelOutputCandidates(model) {
  return listUniqueTensorNames([
    ...(Array.isArray(model?.outputs) ? model.outputs.map((entry) => entry?.name) : []),
    ...(Array.isArray(model?.outputNodes) ? model.outputNodes : []),
    ...(Array.isArray(model?.executor?.graph?.outputs) ? model.executor.graph.outputs.map((entry) => entry?.name) : []),
    'PartitionedCall/Identity_13',
  ])
}

function looksLikeLabelOutput(tensorShape, expectedLabelCount) {
  if (!Array.isArray(tensorShape) || !expectedLabelCount) return false
  const numericShape = tensorShape.map((value) => Number(value)).filter((value) => Number.isFinite(value) && value > 0)
  if (!numericShape.length) return false
  const lastDimension = numericShape[numericShape.length - 1]
  return lastDimension === expectedLabelCount
}

async function resolveModelIo(model, expectedLabelCount) {
  const inputCandidates = getModelInputCandidates(model)
  const outputCandidates = getModelOutputCandidates(model)

  const preferredInput = inputCandidates[0] || 'melspectrogram'

  const shapedOutput = outputCandidates.find((candidate) => {
    const matchingOutput = Array.isArray(model?.outputs)
      ? model.outputs.find((entry) => normalizeTensorName(entry?.name) === candidate)
      : null
    return looksLikeLabelOutput(matchingOutput?.shape, expectedLabelCount)
  })

  if (shapedOutput) {
    return {
      inputName: preferredInput,
      outputName: shapedOutput,
    }
  }

  if (outputCandidates.length <= 1 && inputCandidates.length <= 1) {
    return {
      inputName: preferredInput,
      outputName: outputCandidates[0] || null,
    }
  }

  const probeTensor = tf.zeros([1, MAEST_PATCH_FRAMES, MAEST_BANDS], 'float32')

  try {
    for (const inputName of inputCandidates.length ? inputCandidates : [preferredInput]) {
      for (const outputName of outputCandidates) {
        try {
          const rawOutput = await runGraphModel(model, { [inputName]: probeTensor }, outputName)

          const tensor = Array.isArray(rawOutput) ? rawOutput[0] : rawOutput
          const values = await tensor?.data?.()
          const valueCount = values?.length || 0
          const matchesLabelCount = valueCount === expectedLabelCount || looksLikeLabelOutput(tensor?.shape, expectedLabelCount)
          tf.dispose(rawOutput)

          if (matchesLabelCount) {
            return {
              inputName,
              outputName,
            }
          }
        } catch {
          // Ignore incompatible endpoints while probing model I/O.
        }
      }
    }
  } finally {
    probeTensor.dispose()
  }

  return {
    inputName: preferredInput,
    outputName: outputCandidates[0] || null,
  }
}

function normalizeScoreMap(scoreMap) {
  const normalized = Object.fromEntries(APP_GENRES.map((genre) => [genre, Number(scoreMap[genre] || 0)]))
  const total = Object.values(normalized).reduce((sum, value) => sum + value, 0)

  if (total <= 0) {
    return Object.fromEntries(APP_GENRES.map((genre) => [genre, 1 / APP_GENRES.length]))
  }

  for (const genre of APP_GENRES) {
    normalized[genre] /= total
  }

  return normalized
}

function smoothScores(nextScores) {
  const smoothed = {}
  for (const genre of APP_GENRES) {
    const previous = smoothedScores[genre] || 0
    const incoming = nextScores[genre] || 0
    smoothed[genre] = (previous * (1 - SCORE_SMOOTHING_ALPHA)) + (incoming * SCORE_SMOOTHING_ALPHA)
  }
  smoothedScores = normalizeScoreMap(smoothed)
  return smoothedScores
}

function applySelectionWeights(scores) {
  const weighted = { ...scores }

  for (const genre of APP_GENRES) {
    weighted[genre] *= contextWeights[genre] || 1
  }

  if (currentGenre !== 'unknown') {
    weighted[currentGenre] *= (1 + CURRENT_GENRE_STICKINESS)
  }

  if (candidateGenre && candidateGenre !== 'unknown') {
    weighted[candidateGenre] *= (1 + CANDIDATE_GENRE_STICKINESS)
  }

  return normalizeScoreMap(weighted)
}

function selectGenre(scoreMap) {
  const rawScores = smoothScores(normalizeScoreMap(scoreMap))
  const weightedScores = applySelectionWeights(rawScores)
  const rawSorted = Object.entries(rawScores).sort((a, b) => b[1] - a[1])
  const weightedSorted = Object.entries(weightedScores).sort((a, b) => b[1] - a[1])
  const [topGenre = 'unknown', topScore = 0] = rawSorted[0] || []
  const secondScore = rawSorted[1]?.[1] || 0
  const rawMargin = topScore - secondScore
  const weightedWinner = weightedSorted[0]?.[0] || topGenre

  let selectedGenre = topGenre
  if (topScore < MIN_CONFIDENCE || rawMargin < MIN_MARGIN) {
    selectedGenre = currentGenre !== 'unknown' ? currentGenre : topGenre
  } else if (weightedWinner !== topGenre) {
    const weightedWinnerRaw = rawScores[weightedWinner] || 0
    if ((topScore - weightedWinnerRaw) <= MIN_MARGIN) {
      selectedGenre = weightedWinner
    }
  }

  return {
    genre: selectedGenre,
    rawScores,
    weightedScores,
    topGenres: rawSorted.slice(0, 5).map(([genre, raw]) => ({
      genre,
      raw,
      weighted: weightedScores[genre] || 0,
    })),
    rawConfidence: rawScores[selectedGenre] || 0,
    weightedConfidence: weightedScores[selectedGenre] || 0,
  }
}

function resetStreamingState() {
  streamGeneration++
  const minimumCapacity = Math.ceil(currentSampleRate * MODEL_WINDOW_SECONDS)
  if (!audioRingBuffer || audioRingCapacity !== minimumCapacity) {
    audioRingBuffer = new Float32Array(minimumCapacity)
    audioRingCapacity = minimumCapacity
  }
  audioRingWriteIndex = 0
  audioRingLength = 0
  isAnalysisRunning = false
  currentGenre = 'unknown'
  candidateGenre = null
  candidateCount = 0
  failureCount = 0
  windowsToSkip = 0
  if (detectorStatus.reason === 'retrying') detectorStatus = { mode: 'maest', reason: 'ready', detail: 'Genre detector restarted.' }
  smoothedScores = Object.fromEntries(APP_GENRES.map((genre) => [genre, 1 / APP_GENRES.length]))
}

async function fetchJson(url) {
  const response = await fetch(url, { cache: 'no-store' })
  if (!response.ok) return null
  return response.json().catch(() => null)
}

async function fetchText(url) {
  const response = await fetch(url, { cache: 'no-store' })
  if (!response.ok) return null
  return response.text().catch(() => null)
}

function formatErrorMessage(error) {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  try {
    return JSON.stringify(error)
  } catch {
    return String(error)
  }
}

function parseLabelsFromText(text) {
  if (!text) return []
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
}

async function assetExists(url) {
  for (const method of ['HEAD', 'GET']) {
    try {
      const response = await fetch(url, { method, cache: 'no-store' })
      if (response.ok) return true
    } catch {
      // Ignore failed probes and try the next lightweight strategy.
    }
  }

  return false
}

function buildMissingAssetDetail(preflight) {
  const missing = []
  if (!preflight.runtimeLoaderReady) missing.push('models/essentia-wasm.es.js')
  if (!preflight.runtimeBinaryReady) missing.push('models/essentia-wasm.module.wasm')
  if (!preflight.runtimeCoreReady) missing.push('models/essentia.js-core.es.js')
  if (!preflight.graphReady) missing.push('models/maest-30s-pw/model.json')
  if (!preflight.labelsReady && !preflight.metadataReady) missing.push('models/discogs_519labels.txt or models/maest-30s-pw/metadata.json')

  if (!missing.length) return 'Required MAEST assets are unavailable.'
  return `Skipping MAEST initialization because required assets are missing: ${missing.join(', ')}.`
}

async function preflightDetectorAssets() {
  const [
    runtimeLoaderReady,
    runtimeBinaryReady,
    runtimeCoreReady,
    graphReady,
    labelsReady,
    metadataReady,
  ] = await Promise.all([
    assetExists(ESSENTIA_WASM_MODULE_URL),
    assetExists(ESSENTIA_WASM_BINARY_URL),
    assetExists(ESSENTIA_CORE_MODULE_URL),
    assetExists(DEFAULT_GRAPH_URL),
    assetExists(DEFAULT_LABELS_URL),
    assetExists(DEFAULT_METADATA_URL),
  ])

  return {
    runtimeLoaderReady,
    runtimeBinaryReady,
    runtimeCoreReady,
    graphReady,
    labelsReady,
    metadataReady,
    ready: runtimeLoaderReady && runtimeBinaryReady && runtimeCoreReady && graphReady && (labelsReady || metadataReady),
  }
}

async function loadLabelsAndMetadata() {
  const [metadata, labelText] = await Promise.all([
    fetchJson(DEFAULT_METADATA_URL),
    fetchText(DEFAULT_LABELS_URL),
  ])

  const metadataClasses = Array.isArray(metadata?.classes) ? metadata.classes.map((value) => String(value).trim()).filter(Boolean) : []
  const labelClasses = parseLabelsFromText(labelText)
  const labels = metadataClasses.length ? metadataClasses : labelClasses

  return {
    metadata,
    labels,
  }
}

async function resolveRuntime() {
  const [wasmModuleImport, coreModuleImport] = await Promise.all([
    import(/* @vite-ignore */ ESSENTIA_WASM_MODULE_URL),
    import(/* @vite-ignore */ ESSENTIA_CORE_MODULE_URL),
  ])

  const wasmModule = wasmModuleImport?.EssentiaWASM || wasmModuleImport?.default?.EssentiaWASM || wasmModuleImport?.default
  const Core = coreModuleImport?.default || coreModuleImport?.Essentia
  if (!wasmModule || !Core) {
    throw new Error('Essentia runtime files are present but do not expose the expected ES module API.')
  }

  const essentia = new Core(wasmModule)
  return {
    wasmModule,
    essentia,
    delete() {
      if (typeof essentia?.delete === 'function') essentia.delete()
      if (typeof essentia?.shutdown === 'function') essentia.shutdown()
    },
  }
}

async function loadModelAssets() {
  const manifest = await fetchJson(DEFAULT_GRAPH_URL)
  if (!manifest) {
    throw new Error('No TensorFlow.js MAEST graph model was found in models/maest-30s-pw/model.json.')
  }

  if (!manifest.modelTopology || !Array.isArray(manifest.weightsManifest)) {
    throw new Error('The MAEST graph manifest is not a valid TensorFlow.js graph model.')
  }

  const { metadata, labels } = await loadLabelsAndMetadata()
  if (!labels.length) {
    throw new Error('No Discogs labels were found. Add discogs_519labels.txt or maest-30s-pw/metadata.json to public/models/.')
  }

  const model = await tf.loadGraphModel(DEFAULT_GRAPH_URL, { onProgress: undefined })
  const modelIo = await resolveModelIo(model, labels.length)

  return {
    manifest,
    metadata,
    labels,
    model,
    modelIo,
  }
}

async function warmupGraphModel() {
  if (!graphModel) return

  const input = tf.zeros([1, MAEST_PATCH_FRAMES, MAEST_BANDS], 'float32')
  try {
    const rawOutput = await runGraphModel(graphModel, { [modelInputName || 'melspectrogram']: input }, modelOutputName)
    tf.dispose(rawOutput)
  } finally {
    input.dispose()
  }
}

async function loadDetector() {
  if (graphModel && runtime) return
  if (loadPromise) {
    await loadPromise
    return
  }

  loadPromise = (async () => {
    detectorStatus = {
      mode: 'maest',
      reason: 'loading',
      detail: 'Loading Essentia preprocessing and the Discogs-MAEST graph.',
    }

    try {
      const preflight = await preflightDetectorAssets()
      if (!preflight.ready) {
        const detail = buildMissingAssetDetail(preflight)
        detectorStatus = {
          mode: 'unavailable',
          reason: 'missing_assets',
          detail,
        }
        console.warn('[GenreDetector] Skipping MAEST initialization because required assets are unavailable.', preflight)
        return
      }

      if (!await ensureTfBackend()) {
        detectorStatus = {
          mode: 'unavailable', reason: 'no_webgl',
          detail: 'WebGL unavailable. Using tempo to keep the controls responsive.',
        }
        return
      }
      runtime = await resolveRuntime()
      const assets = await loadModelAssets()
      graphModel = assets.model
      modelLabels = assets.labels
      modelInputName = assets.modelIo?.inputName || 'melspectrogram'
      modelOutputName = assets.modelIo?.outputName || null
      await warmupGraphModel()

      detectorStatus = {
        mode: 'maest',
        reason: 'ready',
        detail: `Loaded Essentia preprocessing and Discogs-MAEST (${modelLabels.length} labels; input: ${modelInputName}; output: ${modelOutputName || 'default'}; backend: ${modelBackend}).`,
      }
    } catch (error) {
      detectorStatus = {
        mode: 'unavailable',
        reason: 'load_error',
        detail: formatErrorMessage(error),
      }
      throw error
    }
  })()

  try {
    await loadPromise
  } finally {
    // One failed load must not switch genre off until a restart: the next Start tries again.
    if (detectorStatus.reason !== 'ready') {
      graphModel?.dispose?.()
      loadPromise = graphModel = null
    }
  }
}

function safeDelete(value) {
  if (!value || typeof value.delete !== 'function') return
  try {
    value.delete()
  } catch {
    // Ignore third-party cleanup failures.
  }
}

// Room noise in a pause has no genre, and the model is scaled up to hear it. While silent nothing is collected
// or decided. After a longer silence the next music starts from an empty window.
const SILENCE_RESET_MS = 10000
let silentSince = null
export function setGenreSilent(silent, nowMs = Date.now()) {
  if (!silent) { silentSince = null; return }
  silentSince ??= nowMs
  if (audioRingLength && nowMs - silentSince >= SILENCE_RESET_MS) resetStreamingState()
}

function appendAudioChunk(chunk) {
  if (silentSince != null || !chunk?.length || !audioRingBuffer || audioRingCapacity <= 0) return

  let offset = 0
  while (offset < chunk.length) {
    const writable = Math.min(
      audioRingCapacity - audioRingWriteIndex,
      chunk.length - offset,
    )
    audioRingBuffer.set(chunk.subarray(offset, offset + writable), audioRingWriteIndex)
    audioRingWriteIndex = (audioRingWriteIndex + writable) % audioRingCapacity
    audioRingLength = Math.min(audioRingCapacity, audioRingLength + writable)
    offset += writable
  }
}

function getRecentAudioSamples(sampleCount) {
  if (!audioRingBuffer || sampleCount <= 0) return new Float32Array(0)
  const actualCount = Math.min(sampleCount, audioRingLength)
  if (actualCount <= 0) return new Float32Array(0)

  const output = new Float32Array(actualCount)
  const start = (audioRingWriteIndex - actualCount + audioRingCapacity) % audioRingCapacity

  if (start + actualCount <= audioRingCapacity) {
    output.set(audioRingBuffer.subarray(start, start + actualCount))
  } else {
    const firstLength = audioRingCapacity - start
    output.set(audioRingBuffer.subarray(start), 0)
    output.set(audioRingBuffer.subarray(0, actualCount - firstLength), firstLength)
  }

  return output
}

function normalizeMonoSamples(samples) {
  if (!samples?.length) return new Float32Array(0)

  let peak = 0
  for (let i = 0; i < samples.length; i += 1) {
    const abs = Math.abs(samples[i])
    if (abs > peak) peak = abs
  }

  if (!Number.isFinite(peak) || peak <= 0) {
    return Float32Array.from(samples)
  }

  const scale = peak > 1 ? 1 / peak : 1
  const output = new Float32Array(samples.length)
  for (let i = 0; i < samples.length; i += 1) {
    output[i] = samples[i] * scale
  }

  return output
}

async function resampleAudio(samples, sourceRate, targetRate) {
  if (sourceRate === targetRate) return Float32Array.from(samples)

  const frameCount = Math.max(1, Math.round((samples.length / sourceRate) * targetRate))
  const offlineContext = new OfflineAudioContext(1, frameCount, targetRate)
  const buffer = offlineContext.createBuffer(1, samples.length, sourceRate)
  buffer.copyToChannel(Float32Array.from(samples), 0)

  const source = offlineContext.createBufferSource()
  source.buffer = buffer
  source.connect(offlineContext.destination)
  source.start()

  const rendered = await offlineContext.startRendering()
  return rendered.getChannelData(0).slice(0)
}

function repeatLastFrame(frames, expectedLength) {
  if (!frames.length) {
    return Array.from({ length: expectedLength }, () => new Float32Array(MAEST_BANDS))
  }

  const padded = frames.slice()
  while (padded.length < expectedLength) {
    padded.push(Float32Array.from(padded[padded.length - 1]))
  }

  return padded
}

function yieldToMainThread() {
  return new Promise((resolve) => {
    window.setTimeout(resolve, 0)
  })
}

async function extractMaestPatch(samples) {
  const essentia = runtime?.essentia
  if (!essentia) {
    throw new Error('Essentia runtime is not loaded.')
  }

  const frames = []
  let lastYieldAt = performance.now()
  for (let start = 0; start + MODEL_FRAME_SIZE <= samples.length; start += MODEL_HOP_SIZE) {
    const frame = samples.subarray(start, start + MODEL_FRAME_SIZE)
    let vectorInput = null
    let bands = null

    try {
      vectorInput = essentia.arrayToVector(frame)
      const result = essentia.TensorflowInputMusiCNN(vectorInput)
      bands = result?.bands || result
      frames.push(Float32Array.from(essentia.vectorToArray(bands)))
    } finally {
      safeDelete(bands)
      safeDelete(vectorInput)
    }

    // Prevent multi-second main-thread stalls while preparing large MAEST patches.
    if ((performance.now() - lastYieldAt) >= PATCH_COOPERATIVE_YIELD_MS) {
      await yieldToMainThread()
      lastYieldAt = performance.now()
    }
  }

  const preparedFrames = repeatLastFrame(frames, MAEST_PATCH_FRAMES).slice(-MAEST_PATCH_FRAMES)
  return preparedFrames.flatMap((frame) => Array.from(frame))
}

async function predictMaest(samples) {
  const resampled = await resampleAudio(samples, currentSampleRate, MODEL_SAMPLE_RATE)
  const normalized = normalizeMonoSamples(resampled.slice(-MODEL_WINDOW_SAMPLES))
  const flattenedPatch = (await extractMaestPatch(normalized)).map((v) => (v - MAEST_INPUT_MEAN) / (2 * MAEST_INPUT_STD))

  // Give the UI a chance to paint before model execution.
  await yieldToMainThread()

  const input = tf.tensor(flattenedPatch, [1, MAEST_PATCH_FRAMES, MAEST_BANDS], 'float32')
  const inputName = modelInputName || 'melspectrogram'
  const modelInputs = { [inputName]: input }

  try {
    const rawOutput = await runGraphModel(graphModel, modelInputs, modelOutputName)

    const tensor = Array.isArray(rawOutput) ? rawOutput[0] : rawOutput
    const values = await tensor.data()
    const output = Array.from(values)
    tf.dispose(rawOutput)

    if (modelLabels.length && output.length !== modelLabels.length) {
      throw new Error(`MAEST output size mismatch: expected ${modelLabels.length}, received ${output.length}${modelOutputName ? ` from ${modelOutputName}` : ''}.`)
    }

    return output
  } finally {
    input.dispose()
  }
}

/** Each genre's score is the sum of its labels' probabilities, so a genre's size does not count against it. */
function aggregateDiscogsScores(logits) {
  const genreScores = buildGenreScoreMap()
  logits.forEach((score, index) => {
    const value = Number(score)
    if (Number.isFinite(value) && value > 0) genreScores[mapDiscogsLabelToGenre(modelLabels[index] || '')] += value
  })
  return normalizeScoreMap(genreScores)
}

function loopToLength(samples, length) {
  const output = new Float32Array(length)
  for (let offset = 0; offset < length && samples.length; offset += samples.length) {
    output.set(samples.subarray(0, Math.min(samples.length, length - offset)), offset)
  }
  return output
}

function recoverFromFailure() {
  failureCount = 0
  if (detectorStatus.reason === 'retrying') {
    detectorStatus = { mode: 'maest', reason: 'ready', detail: 'Genre inference recovered.' }
  }
}

function report(genre, selection, provisional) {
  callback?.({
    genre,
    provisional,
    confidence: selection.weightedScores[genre] || 0,
    rawConfidence: selection.rawScores[genre] || 0,
    weightedConfidence: selection.weightedScores[genre] || 0,
    scores: selection.rawScores,
    weightedScores: selection.weightedScores,
    topGenres: selection.topGenres,
  })
}

async function runAnalysis() {
  if (silentSince != null || isAnalysisRunning || !['ready', 'retrying'].includes(detectorStatus.reason)) return

  // Before the window is full, the audio so far is looped to fill it and the
  // verdict is marked provisional; the first full window replaces it.
  const provisional = audioRingLength < audioRingCapacity
  if (provisional && audioRingLength < currentSampleRate * PROVISIONAL_MIN_SECONDS) return

  if (windowsToSkip > 0) {
    windowsToSkip -= 1
    return
  }

  const generation = streamGeneration
  isAnalysisRunning = true

  try {
    const windowSamples = provisional
      ? loopToLength(getRecentAudioSamples(audioRingLength), audioRingCapacity)
      : getRecentAudioSamples(audioRingCapacity)
    const logits = await predictWindow(windowSamples)
    if (generation !== streamGeneration || silentSince != null) return
    logitsTap?.(logits)
    const aggregatedScores = aggregateDiscogsScores(logits)
    const selection = selectGenre(aggregatedScores)
    recoverFromFailure()

    if (provisional) {
      report(selection.genre, selection, true)
      return
    }

    if (selection.genre === candidateGenre) {
      candidateCount += 1
    } else {
      candidateGenre = selection.genre
      candidateCount = 1
    }

    if (candidateCount >= HYSTERESIS_WINDOWS) currentGenre = selection.genre

    // Every window, not only on change, so the scores on screen stay current.
    if (currentGenre !== 'unknown') report(currentGenre, selection, false)
  } catch (error) {
    if (generation !== streamGeneration) return
    // Retry with backoff: next window, then skip 1, 3, 7… windows, at most a minute apart.
    failureCount += 1
    windowsToSkip = Math.min(2 ** (failureCount - 1) - 1, MAX_RETRY_SKIP_WINDOWS)
    detectorStatus = {
      mode: 'maest',
      reason: 'retrying',
      detail: `Genre inference failed (${formatErrorMessage(error)}); retrying.`,
    }
    console.warn('[GenreDetector] MAEST inference failed, will retry:', error)
  } finally {
    if (generation === streamGeneration) isAnalysisRunning = false
  }
}

export async function initGenreDetector(contextGenres = []) {
  setContextWeights(contextGenres)
  try {
    await loadDetector()
  } catch (error) {
    console.warn('[GenreDetector] Initialization warning:', error)
  }
  return getGenreDetectorStatus()
}

export function setContextWeights(contextGenres) {
  contextWeights = {}
  for (const genre of contextGenres || []) {
    if (APP_GENRES.includes(genre)) {
      contextWeights[genre] = CONTEXT_BOOST
    }
  }
}

export async function startGenreDetector(audioContext, cb) {
  callback = cb
  silentSince = null
  currentSampleRate = audioContext?.sampleRate || currentSampleRate
  resetStreamingState()

  if (detectorStatus.reason !== 'ready') {
    try {
      await loadDetector()
    } catch (error) {
      console.warn('[GenreDetector] Start skipped:', error)
    }
  }

  // Every start has its own callback. If audio was stopped or restarted during a wait, this one is over:
  // going on would add a second analysis timer that nothing stops.
  const over = () => callback !== cb
  if (over() || detectorStatus.reason !== 'ready') {
    return null
  }

  if (!audioContext?.audioWorklet) {
    throw new Error('AudioWorklet is unavailable in this environment.')
  }

  if (!loadedWorkletContexts.has(audioContext)) {
    await audioContext.audioWorklet.addModule(GENRE_BUFFER_WORKLET_URL)
    loadedWorkletContexts.add(audioContext)
  }
  if (over()) return null

  const processor = new AudioWorkletNode(audioContext, 'genre-buffer-processor', {
    numberOfInputs: 1,
    numberOfOutputs: 0,
    channelCount: 1,
    channelCountMode: 'explicit',
    channelInterpretation: 'speakers',
    processorOptions: {
      chunkSize: ANALYSIS_CHUNK_SIZE,
    },
  })

  processor.port.onmessage = (event) => {
    const chunk = normalizeMonoSamples(new Float32Array(event.data))
    appendAudioChunk(chunk)
  }

  processorNode = processor
  processorMessagePort = processor.port
  analysisInterval = window.setInterval(() => runAnalysis(), ANALYSIS_INTERVAL_MS)

  return processor
}

export function stopGenreDetector() {
  if (analysisInterval) {
    window.clearInterval(analysisInterval)
    analysisInterval = null
  }

  if (processorMessagePort) {
    processorMessagePort.onmessage = null
    processorMessagePort.close()
    processorMessagePort = null
  }

  if (processorNode) {
    processorNode.disconnect()
    processorNode = null
  }

  callback = null
  resetStreamingState()
}

export function getGenreDetectorStatus() {
  return { ...detectorStatus }
}

export function getCurrentGenre() {
  return currentGenre
}

// ponytail: test seam so the detector's scheduling runs in node without the 337 MB model.
export function useGenreModelForTest({ predict, labels }) {
  predictWindow = predict
  modelLabels = labels
  detectorStatus = { mode: 'maest', reason: 'ready', detail: 'Test model.' }
}

// ponytail: test seam so the accuracy harness can cache the model's raw label scores per window.
export function tapGenreLogitsForTest(fn) {
  logitsTap = fn
}

// Dedicated offline qualification entry. Never loaded by the operator UI.
export async function inferCalibrationSignal() {
  if (callback || isAnalysisRunning) throw Error('Stop capture before checking offline inference')
  await loadDetector()
  if (detectorStatus.reason!=='ready') throw Error(detectorStatus.detail)
  const samples = Float32Array.from({length:currentSampleRate*MODEL_WINDOW_SECONDS},(_,i)=>{
    const t=i/currentSampleRate
    return .25*Math.sin(2*Math.PI*110*t)+.5*Math.exp(-20*(t%.5))*Math.sin(2*Math.PI*55*t)
  })
  const values=await predictMaest(samples)
  if (values.length!==519 || !values.every(Number.isFinite) || Math.max(...values)<=Math.min(...values)) throw Error('Invalid offline MAEST output')
  return {backend:modelBackend,labels:values.length,top:modelLabels[values.indexOf(Math.max(...values))],scores:aggregateDiscogsScores(values)}
}
