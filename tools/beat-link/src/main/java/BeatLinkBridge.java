import com.google.gson.JsonArray;
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;
import io.kaitai.struct.ByteBufferKaitaiStream;
import org.deepsymmetry.beatlink.*;
import org.deepsymmetry.beatlink.data.*;
import org.deepsymmetry.beatlink.dbserver.ConnectionManager;
import org.deepsymmetry.cratedigger.pdb.RekordboxAnlz.*;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.*;

/** Optional, isolated helper. Only --live may join Pro DJ Link. */
public final class BeatLinkBridge {
    private static final PrintWriter output = new PrintWriter(System.out, true, StandardCharsets.UTF_8);
    private static final int MAX_BEATS = 16384, MAX_PHRASES = 1024;
    private static final long SECOND = 1_000_000_000L;

    private static void error(String message) {
        JsonObject event = new JsonObject();
        event.addProperty("type", "error");
        event.addProperty("message", message);
        output.println(event);
        System.err.println("DJ Link bridge: " + message);
    }

    private record Player(int number, String address) {
        JsonObject message() {
            JsonObject msg = new JsonObject();
            msg.addProperty("number", number);
            msg.addProperty("address", address);
            return msg;
        }

        JsonObject clear() {
            JsonObject msg = message();
            msg.add("trackId", JsonNull.INSTANCE);
            msg.addProperty("playing", false);
            return msg;
        }
    }

    private record Position(int beat, boolean playing, boolean looping, boolean reverse, boolean onAir, boolean master) {}

    private static String kind(SongStructureEntry phrase) {
        Object raw = phrase.kind();
        Enum<?> id = raw instanceof PhraseHigh high ? high.id() :
                     raw instanceof PhraseMid mid ? mid.id() :
                     raw instanceof PhraseLow low ? low.id() : null;
        if (id == null) return "other";
        if (id.name().startsWith("VERSE_")) return "verse";
        return switch (id.name()) {
            case "INTRO", "UP", "DOWN", "CHORUS", "BRIDGE", "OUTRO" -> id.name().toLowerCase(Locale.ROOT);
            default -> "other";
        };
    }

    private static JsonObject structure(TaggedSection section) {
        if (section == null || !(section.body() instanceof SongStructureTag tag)
                || tag.lenEntries() < 1 || tag.lenEntries() > MAX_PHRASES) return null;
        JsonObject result = new JsonObject();
        JsonArray phrases = new JsonArray();
        int last = 0;
        for (SongStructureEntry entry : tag.body().entries()) {
            if (entry.beat() <= last || entry.beat() > tag.body().endBeat()) return null;
            JsonObject phrase = new JsonObject();
            phrase.addProperty("beat", entry.beat());
            phrase.addProperty("kind", kind(entry));
            phrases.add(phrase);
            last = entry.beat();
        }
        result.add("phrases", phrases);
        result.addProperty("endBeat", tag.body().endBeat());
        return result;
    }

    private static JsonArray grid(BeatGrid grid) {
        if (grid == null || grid.beatCount < 1 || grid.beatCount > MAX_BEATS) return null;
        JsonArray result = new JsonArray(grid.beatCount);
        long last = -1;
        for (int i = 1; i <= grid.beatCount; i++) {
            long ms = grid.getTimeWithinTrack(i);
            int beat = grid.getBeatWithinBar(i);
            if (ms <= last || beat < 1 || beat > 4) return null;
            JsonObject item = new JsonObject();
            item.addProperty("ms", ms);
            item.addProperty("beat", beat);
            if (grid.getBpm(i) > 0) item.addProperty("bpm", grid.getBpm(i) / 100.0);
            result.add(item);
            last = ms;
        }
        return result;
    }

    // Work belongs to this load only. A result arriving after a deck change cannot reach the new track.
    private static final class Load {
        final DataReference track;
        final String id;
        private static long serial;
        final long generation = ++serial;
        String medium = "";
        volatile boolean failed;
        boolean missingDb;
        volatile boolean cancelled, busy;
        volatile JsonObject metadata, analysis;
        volatile JsonArray beats;
        int attempts;
        long retryAt, lastFull, lastSent;
        Position lastPosition;
        JsonObject sentMetadata, sentAnalysis;
        JsonArray sentBeats;

        Load(DataReference track) {
            this.track = track;
            id = track.player + "-" + track.slot.name() + "-" + track.trackType.name() + "-" +
                    Integer.toUnsignedString(track.rekordboxId);
        }

        void request(ThreadPoolExecutor workers, long now) {
            missingDb = ConnectionManager.getInstance().getPlayerDBServerPort(track.player) <= 0;
            if (busy || attempts >= 2 || (attempts > 0 && now < retryAt)
                    || (metadata != null && beats != null && analysis != null)
                    || missingDb) return;
            busy = true;
            failed = false;
            try {
                workers.execute(this::fetch);
                attempts++;
                retryAt = now + 5 * SECOND;
            } catch (RejectedExecutionException full) {
                busy = false; // Try again when a worker is free.
            }
        }

        private void fetch() {
            try {
                if (!cancelled && metadata == null) {
                    TrackMetadata detail = MetadataFinder.getInstance().requestMetadataFrom(track);
                    if (detail != null && track.equals(detail.trackReference)) {
                        JsonObject data = new JsonObject();
                        if (detail.getTitle() != null) data.addProperty("title", detail.getTitle());
                        if (detail.getArtist() != null) data.addProperty("artist", detail.getArtist().label);
                        metadata = data;
                    }
                }
                if (!cancelled && beats == null) {
                    BeatGrid data = BeatGridFinder.getInstance().requestBeatGridFrom(track);
                    if (data != null && track.equals(data.dataReference)) beats = grid(data);
                }
                if (!cancelled && analysis == null) {
                    analysis = structure(AnalysisTagFinder.getInstance().requestAnalysisTagFrom(track, ".EXT", "PSSI"));
                }
            } catch (RuntimeException e) {
                failed = true;
                System.err.println("Track data unavailable for " + id + " (" + e.getMessage() + ")");
            } finally {
                busy = false;
            }
        }

        JsonObject update(Player player, Position pos, long now) {
            JsonObject info = metadata, sections = analysis;
            JsonArray times = beats;
            boolean full = lastPosition == null || now - lastFull >= 15 * SECOND;
            if (!full && pos.equals(lastPosition) && now - lastSent < SECOND
                    && info == sentMetadata && sections == sentAnalysis && times == sentBeats) return null;
            JsonObject msg = player.message();
            msg.addProperty("trackId", id);
            msg.addProperty("generationId", generation);
            msg.addProperty("mediaId", generation);
            msg.addProperty("analysisStatus", missingDb ? "No database" : failed ? "Failed" :
                info != null && sections != null && times != null ? "Ready" :
                busy || attempts < 2 ? "Loading" : times != null || info != null || sections != null ? "Partial" : "Unavailable");
            if (pos.beat > 0) msg.addProperty("beat", pos.beat);
            msg.addProperty("playing", pos.playing && pos.beat > 0);
            msg.addProperty("looping", pos.looping);
            msg.addProperty("reverse", pos.reverse);
            msg.addProperty("onAir", pos.onAir);
            msg.addProperty("master", pos.master);
            if (info != null && (full || info != sentMetadata)) info.entrySet().forEach(e -> msg.add(e.getKey(), e.getValue()));
            if (sections != null && (full || sections != sentAnalysis)) sections.entrySet().forEach(e -> msg.add(e.getKey(), e.getValue()));
            if (times != null && (full || times != sentBeats)) msg.add("grid", times);
            sentMetadata = info;
            sentAnalysis = sections;
            sentBeats = times;
            lastPosition = pos;
            lastSent = now;
            if (full) lastFull = now;
            return msg;
        }
    }

    private final Map<Player, Load> loads = new HashMap<>();
    private final Map<Player, Long> announcements = new HashMap<>();
    private final ThreadPoolExecutor workers = new ThreadPoolExecutor(2, 2, 0, TimeUnit.SECONDS, new ArrayBlockingQueue<>(8));
    private long lastResponse, lastHeartbeat;
    private final Map<SlotReference, Long> changes = new ConcurrentHashMap<>();
    private final Map<Integer, Long> retries = new ConcurrentHashMap<>();
    private String medium(DataReference ref) {
        SlotReference slot = SlotReference.getSlotReference(ref);
        MediaDetails details = MetadataFinder.getInstance().getMediaDetailsFor(slot);
        return changes.getOrDefault(slot, 0L) + "/" + (details == null ? "" : details.hashKey());
    }

    private void poll(VirtualCdj cdj, InterfaceAddress network) {
        long now = System.nanoTime();
        Set<Player> current = new HashSet<>();
        for (DeviceUpdate update : cdj.getLatestStatus()) {
            if (!(update instanceof CdjStatus status) || now - status.getTimestamp() > 2 * SECOND
                    || !Util.sameNetwork(network.getNetworkPrefixLength(), network.getAddress(), status.getAddress())) continue;
            lastResponse = now;
            Player player = new Player(status.getDeviceNumber(), status.getAddress().getHostAddress());
            if (player.number < 1 || player.number > 6 || !status.isTrackLoaded() ||
                    status.getRekordboxId() == 0 || status.getTrackType() != CdjStatus.TrackType.REKORDBOX ||
                    status.getTrackSourceSlot() == CdjStatus.TrackSourceSlot.NO_TRACK ||
                    status.getTrackSourceSlot() == CdjStatus.TrackSourceSlot.UNKNOWN) continue;
            current.add(player);
            DataReference ref = new DataReference(status.getTrackSourcePlayer(), status.getTrackSourceSlot(),
                    status.getRekordboxId(), status.getTrackType());
            Load load = loads.get(player);
            String media = medium(ref);
            if (load == null || !ref.equals(load.track) || !media.equals(load.medium)) {
                if (load != null) load.cancelled = true;
                load = new Load(ref);
                load.medium = media;
                loads.put(player, load);
            }
            if (!load.busy && retries.remove(player.number, load.generation)) {
                load.attempts = 0;
                load.retryAt = 0;
                load.lastPosition = null;
            }
            load.request(workers, now);
            JsonObject msg = load.update(player, new Position(status.getBeatNumber(), status.isPlaying(),
                    status.isLooping(), status.isPlayingBackwards(), status.isOnAir(), status.isTempoMaster()), now);
            if (msg != null) output.println(msg);
        }
        loads.entrySet().removeIf(entry -> {
            if (current.contains(entry.getKey())) return false;
            entry.getValue().cancelled = true;
            output.println(entry.getKey().clear());
            return true;
        });
    }

    private void announce(Set<DeviceAnnouncement> devices) {
        Set<Player> current = new HashSet<>();
        for (DeviceAnnouncement device : devices) {
            Player player = new Player(device.getDeviceNumber(), device.getAddress().getHostAddress());
            current.add(player);
            if (Objects.equals(announcements.put(player, device.getTimestamp()), device.getTimestamp())) continue;
            JsonObject msg = player.message();
            msg.addProperty("type", "device");
            msg.addProperty("name", device.getDeviceName());
            byte[] raw = device.getPacketBytes();
            msg.addProperty("kind", raw.length > 0x34 ? Byte.toUnsignedInt(raw[0x34]) : 0);
            msg.addProperty("mac", HexFormat.ofDelimiter(":").formatHex(device.getHardwareAddress()));
            output.println(msg);
        }
        announcements.keySet().retainAll(current);
    }

    // Beat Link chooses the first matching interface itself. Refuse ambiguous routes before joining.
    private static InterfaceAddress route(Set<DeviceAnnouncement> devices, String wanted) throws IOException {
        InterfaceAddress selected = null;
        List<NetworkInterface> adapters = Collections.list(NetworkInterface.getNetworkInterfaces());
        for (DeviceAnnouncement device : devices) {
            if (device.isOpusQuad) throw new IOException("Opus Quad compatibility mode is unsupported.");
            InterfaceAddress match = null;
            for (NetworkInterface adapter : adapters) {
                InterfaceAddress candidate = Util.findMatchingAddress(device, adapter);
                if (candidate == null) continue;
                if (match != null) throw new IOException("Multiple interfaces reach the same DJ Link player.");
                match = candidate;
            }
            if (match == null || (selected != null && !match.equals(selected))
                    || (wanted != null && !wanted.equals(match.getAddress().getHostAddress()))) {
                throw new IOException("DJ Link devices must share one selected network interface.");
            }
            selected = match;
        }
        return selected;
    }

    private void live(String wanted, int reserved) throws Exception {
        Thread owner = new Thread(() -> {
            try {
                BufferedReader input = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.US_ASCII));
                String line;
                while ((line = input.readLine()) != null) {
                    if (line.matches("retry [1-6] [1-9][0-9]{0,15}")) {
                        String[] parts = line.split(" ");
                        retries.put(Integer.parseInt(parts[1]), Long.parseLong(parts[2]));
                    }
                }
            } catch (IOException ignored) { }
            System.exit(0);
        }, "Parent lifetime");
        owner.setDaemon(true);
        owner.start();
        ScheduledExecutorService startup = Executors.newSingleThreadScheduledExecutor();
        startup.schedule(() -> {
            error("DJ Link startup timed out.");
            System.exit(1);
        }, 25, TimeUnit.SECONDS);

        DeviceFinder finder = DeviceFinder.getInstance();
        finder.start();
        long started = System.nanoTime();
        while (finder.getCurrentDevices().isEmpty()) {
            if (System.nanoTime() - started > 15 * SECOND) throw new IOException("No DJ Link devices found in 15 seconds.");
            Thread.sleep(100);
        }
        // Observe at least the four-second self-assignment window used by Beat Link 8.
        // Fail before CDJ startup if all standard numbers are occupied.
        long observed = System.nanoTime();
        while (System.nanoTime() - observed < 4 * SECOND) {
            Set<DeviceAnnouncement> seen = finder.getCurrentDevices();
            route(seen, wanted);
            announce(seen);
            Thread.sleep(100);
        }
        Set<DeviceAnnouncement> devices = finder.getCurrentDevices();
        InterfaceAddress network = route(devices, wanted);
        if (network == null) throw new IOException("DJ Link device disappeared during startup.");
        announce(devices);
        if (devices.stream().map(DeviceAnnouncement::getDeviceNumber).filter(n -> n >= 1 && n <= 4)
                .distinct().count() == 4) throw new IOException("No free DJ Link player number from 1 to 4.");
        VirtualCdj cdj = VirtualCdj.getInstance();
        cdj.setUseStandardPlayerNumber(true);
        if (reserved < 1 || reserved > 4 || devices.stream().anyMatch(d -> d.getDeviceNumber() == reserved))
            throw new IOException("Reserved player number is unavailable.");
        if (!cdj.start((byte)reserved) || cdj.getDeviceNumber() != reserved || !network.getAddress().equals(cdj.getLocalAddress())) {
            throw new IOException("Could not join the selected DJ Link network.");
        }
        // With a nonstandard number, Beat Link may borrow a real deck's number for metadata.
        if (cdj.getDeviceNumber() < 1 || cdj.getDeviceNumber() > 4 || finder.getCurrentDevices().stream()
                .anyMatch(d -> d.getDeviceNumber() == cdj.getDeviceNumber())) {
            throw new IOException("Could not claim a free DJ Link player number from 1 to 4.");
        }
        ConnectionManager.getInstance().setSocketTimeout(2500);
        // Keep ordinary USB/SD lookups explicit. Beat Link can still query rekordbox collections.
        MetadataFinder.getInstance().setPassive(true);
        MetadataFinder.getInstance().addMountListener(new MountListener() {
            public void mediaMounted(SlotReference slot) { changes.merge(slot, 1L, Long::sum); }
            public void mediaUnmounted(SlotReference slot) { changes.merge(slot, 1L, Long::sum); }
        });
        AnalysisTagFinder.getInstance().start(); // Starts MetadataFinder and ConnectionManager.
        JsonObject ready = new Player(cdj.getDeviceNumber(), cdj.getLocalAddress().getHostAddress()).message();
        ready.addProperty("type", "ready");
        output.println(ready);
        startup.shutdownNow();
        lastResponse = System.nanoTime();
        while (cdj.isRunning() && finder.isRunning() && !output.checkError()) {
            devices = finder.getCurrentDevices();
            if (cdj.getDeviceNumber() != reserved) throw new IOException("Reserved player number changed.");
            Set<Integer> numbers = new HashSet<>();
            for (DeviceAnnouncement device : devices) {
                if (!numbers.add(device.getDeviceNumber())) throw new IOException("Duplicate device number. Returning to passive listening.");
                if (device.getDeviceNumber() == cdj.getDeviceNumber()) {
                    throw new IOException("The virtual DJ Link player number is now occupied.");
                }
                if (!Util.sameNetwork(network.getNetworkPrefixLength(), network.getAddress(), device.getAddress())) {
                    throw new IOException("A second DJ Link network appeared.");
                }
            }
            announce(devices);
            poll(cdj, network);
            if (System.nanoTime() - lastHeartbeat > SECOND) {
                JsonObject heartbeat = new Player(reserved, wanted).message();
                heartbeat.addProperty("type", "heartbeat");
                output.println(heartbeat);
                lastHeartbeat = System.nanoTime();
            }
            if (System.nanoTime() - lastResponse > 15 * SECOND) {
                throw new IOException("No DJ Link player status received for 15 seconds.");
            }
            Thread.sleep(80);
        }
        throw new IOException("DJ Link bridge disconnected.");
    }

    private static void selfTest(String fixture) throws Exception {
        Player player = new Player(2, "192.0.2.2");
        DataReference ref = new DataReference(1, CdjStatus.TrackSourceSlot.USB_SLOT, 77, CdjStatus.TrackType.REKORDBOX);
        Load load = new Load(ref);
        Position pos = new Position(3, true, false, false, true, true);
        JsonObject initial = load.update(player, pos, 0);
        if (!initial.has("beat") || load.update(player, pos, 1) != null) throw new AssertionError("Status deduplication");
        load.metadata = new JsonObject();
        load.metadata.addProperty("title", "Offline \"track\"");
        load.metadata.addProperty("artist", "Demo");
        int count = 1024;
        int[] bars = new int[count], bpms = new int[count];
        long[] times = new long[count];
        for (int i = 0; i < count; i++) {
            bars[i] = i % 4 + 1;
            bpms[i] = 12000;
            times[i] = i * 500L;
        }
        load.beats = grid(new BeatGrid(ref, bars, bpms, times));
        if (load.beats.size() != count || load.beats.get(2).getAsJsonObject().get("ms").getAsLong() != 1000
                || load.beats.get(2).getAsJsonObject().get("bpm").getAsDouble() != 120) throw new AssertionError("Beat grid");
        if (fixture != null) {
            byte[] raw = Files.readAllBytes(Path.of(fixture));
            load.analysis = structure(new TaggedSection(new ByteBufferKaitaiStream(Arrays.copyOfRange(raw, 4, raw.length))));
            if (load.analysis == null) throw new AssertionError("PSSI");
        }
        JsonObject complete = load.update(player, pos, 2);
        JsonObject heartbeat = load.update(player, pos, 2 * SECOND);
        if (!complete.has("grid") || heartbeat.has("grid")
                || !complete.equals(load.update(player, pos, 15 * SECOND))) throw new AssertionError("Refresh");
        JsonObject reverse = load.update(player, new Position(3, true, false, true, true, true), 15 * SECOND + 1);
        if (!reverse.get("reverse").getAsBoolean() || reverse.has("grid")) throw new AssertionError("Reverse");
        Load replacement = new Load(new DataReference(1, CdjStatus.TrackSourceSlot.SD_SLOT, 77, CdjStatus.TrackType.REKORDBOX));
        if (replacement.id.equals(load.id) || replacement.update(player, pos, 0).has("grid")) {
            throw new AssertionError("Source slot identity");
        }
        Load swapped = new Load(ref);
        if (swapped.generation == load.generation || swapped.update(player, pos, 1).has("title"))
            throw new AssertionError("Replaced same-ID medium");
        swapped.missingDb=true;
        if (!"No database".equals(swapped.update(player,pos,2*SECOND).get("analysisStatus").getAsString()))
            throw new AssertionError("Database status");
        if (!player.clear().get("trackId").isJsonNull()) throw new AssertionError("Unload");
        output.println(complete);
        output.println(player.clear());
        System.err.println("Offline bridge checks passed.");
    }

    public static void main(String[] args) {
        System.setProperty("java.awt.headless", "true");
        System.setProperty("org.slf4j.simpleLogger.defaultLogLevel", "warn");
        try {
            if (args.length >= 1 && args.length <= 2 && args[0].equals("--self-test")) {
                selfTest(args.length == 2 ? args[1] : null);
            } else if (args.length == 5 && args[1].equals("--interface")
                    && args[2].matches("[0-9]{1,3}(\\.[0-9]{1,3}){3}") && args[0].equals("--live") && args[3].equals("--player") && args[4].matches("[1-4]")) {
                new BeatLinkBridge().live(args[2], Integer.parseInt(args[4]));
            } else {
                System.err.println("Usage: java -jar bridge.jar --live --interface IPv4 --player 1..4 | --self-test [PSSI-file]");
                System.exit(2);
            }
            System.exit(0);
        } catch (Exception e) {
            error(e.getMessage() == null ? e.toString() : e.getMessage());
            System.exit(1);
        }
    }
}
