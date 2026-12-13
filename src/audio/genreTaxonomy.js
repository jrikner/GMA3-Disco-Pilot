export const APP_GENRES = ['techno', 'edm', 'hiphop', 'pop', 'eighties', 'latin', 'rock', 'corporate']

const styles = (parent, list) => list.split('|').map((style) => `${parent}---${style}`)

/**
 * Every one of the model's 519 Discogs labels ("Parent---Style"), listed once
 * under the app genre whose looks fit it. Corporate is the calm, ambient look:
 * classical, jazz, folk and spoken word go there. Edit by moving a style.
 */
export const DISCOGS_GENRE_TABLE = {
  techno: [
    ...styles('Electronic', 'Acid|Bleep|Deep Techno|Doomcore|Dub Techno|EBM|Gabber|Hard Beat|Hard Techno|Hardcore|Industrial|J-Core|Lento Violento|Makina|Minimal|Minimal Techno|New Beat|Power Electronics|Rhythmic Noise|Schranz|Speedcore|Techno'),
  ],
  edm: [
    ...styles('Electronic', 'Acid House|Baltimore Club|Bassline|Beatdown|Big Beat|Breakbeat|Breakcore|Breaks|Broken Beat|Deep House|Donk|Drum n Bass|Dub|Dubstep|Electro|Electro House|Euro House|Eurodance|Footwork|Garage House|Ghetto|Ghetto House|Ghettotech|Glitch Hop|Goa Trance|Halftime|Hands Up|Happy Hardcore|Hard House|Hard Trance|Hardstyle|Hip-House|House|Italo House|Italodance|Juke|Jumpstyle|Jungle|Neo Trance|Nu-Disco|Progressive Breaks|Progressive House|Progressive Trance|Psy-Trance|Speed Garage|Tech House|Tech Trance|Trance|Tribal|Tribal House|Tropical House|UK Funky|UK Garage'),
  ],
  hiphop: [
    ...styles('Electronic', 'Grime|Hip Hop'),
    ...styles('Funk / Soul', 'Afrobeat|Bayou Funk|Contemporary R&B|Free Funk|Funk|Gogo|Neo Soul|New Jack Swing|P.Funk|Psychedelic|Rhythm & Blues|Soul|Swingbeat|UK Street Soul'),
    ...styles('Hip Hop', 'Bass Music|Beatbox|Boom Bap|Bounce|Britcore|Cloud Rap|Conscious|Crunk|Cut-up/DJ|DJ Battle Tool|Electro|G-Funk|Gangsta|Go-Go|Grime|Hardcore Hip-Hop|Hiplife|Horrorcore|Hyphy|Instrumental|Jazzy Hip-Hop|Kwaito|Miami Bass|Pop Rap|Ragga HipHop|RnB/Swing|Screw|Thug Rap|Trap|Trip Hop|Turntablism'),
    ...styles('Jazz', 'Afrobeat'),
    ...styles('Reggae', 'Dancehall|Ragga'),
  ],
  pop: [
    ...styles('Electronic', 'Dance-pop|Disco|Disco Polo'),
    ...styles('Folk, World, & Country', 'Bhangra|Dangdut|Funaná|Gospel|Highlife|Laïkó|Maloya|Mbalax|Mizrahi|Polka|Raï|Salegy|Soukous|Séga|Volksmusik'),
    ...styles('Funk / Soul', 'Disco|Gospel'),
    ...styles('Pop', 'Ballad|Barbershop|Bollywood|Break-In|Bubblegum|Chanson|Enka|Ethno-pop|Europop|Indie Pop|J-pop|K-pop|Karaoke|Kayōkyoku|Levenslied|Music Hall|Novelty|Parody|Schlager|Vocal'),
    ...styles('Reggae', 'Dub|Dub Poetry|Lovers Rock|Mento|Reggae|Reggae Gospel|Reggae-Pop|Rocksteady|Roots Reggae|Ska'),
    ...styles('Rock', 'Doo Wop|Twist|Yé-Yé'),
  ],
  eighties: [
    ...styles('Electronic', 'Chillwave|Chiptune|Darkwave|Electroclash|Euro-Disco|Eurobeat|Freestyle|Hi NRG|Italo-Disco|New Wave|Synth-pop|Synthwave|Vaporwave'),
    ...styles('Funk / Soul', 'Boogie|Minneapolis Sound'),
    ...styles('Pop', 'City Pop'),
    ...styles('Rock', 'Coldwave|NDW|New Wave'),
  ],
  latin: [
    ...styles('Electronic', 'Latin'),
    ...styles('Folk, World, & Country', 'Andean Music|Chacarera|Copla|Flamenco|Kaseko|Pasodoble|Zouk'),
    ...styles('Hip Hop', 'Favela Funk'),
    ...styles('Jazz', 'Afro-Cuban Jazz|Bossa Nova|Latin Jazz'),
    ...styles('Latin', 'Afro-Cuban|Axé|Bachata|Baião|Batucada|Beguine|Bolero|Boogaloo|Bossanova|Carimbó|Cha-Cha|Charanga|Choro|Compas|Conjunto|Corrido|Cubano|Cumbia|Danzon|Descarga|Forró|Gaita|Guaguancó|Guajira|Guaracha|Jibaro|Lambada|MPB|Mambo|Mariachi|Marimba|Merengue|Música Criolla|Norteño|Nueva Cancion|Nueva Trova|Pachanga|Plena|Porro|Quechua|Ranchera|Reggaeton|Rumba|Salsa|Samba|Samba-Canção|Son|Son Montuno|Sonero|Tango|Tejano|Timba|Trova|Vallenato'),
    ...styles('Reggae', 'Calypso|Soca|Steel Band'),
  ],
  rock: [
    ...styles('Blues', 'Boogie Woogie|Chicago Blues|Country Blues|Delta Blues|East Coast Blues|Electric Blues|Harmonica Blues|Jump Blues|Louisiana Blues|Memphis Blues|Modern Electric Blues|Piano Blues|Piedmont Blues|Rhythm & Blues|Texas Blues'),
    ...styles('Folk, World, & Country', 'Bluegrass|Cajun|Country|Hillbilly|Honky Tonk|Western Swing|Zydeco'),
    ...styles('Jazz', 'Jazz-Rock'),
    ...styles('Rock', 'AOR|Acid Rock|Acoustic|Alternative Rock|Arena Rock|Art Rock|Atmospheric Black Metal|Avantgarde|Beat|Black Metal|Blues Rock|Brit Pop|Classic Rock|Country Rock|Crust|Death Metal|Deathcore|Deathrock|Depressive Black Metal|Doom Metal|Dream Pop|Emo|Ethereal|Experimental|Folk Metal|Folk Rock|Funeral Doom Metal|Funk Metal|Garage Rock|Glam|Goregrind|Goth Rock|Gothic Metal|Grindcore|Groove Metal|Grunge|Hard Rock|Hardcore|Heavy Metal|Horror Rock|Indie Rock|Industrial|Industrial Metal|J-Rock|Jangle Pop|K-Rock|Krautrock|Lo-Fi|Math Rock|Melodic Death Metal|Melodic Hardcore|Metalcore|Mod|Neofolk|No Wave|Noise|Noisecore|Nu Metal|Oi|Parody|Pop Punk|Pop Rock|Pornogrind|Post Rock|Post-Hardcore|Post-Metal|Post-Punk|Power Metal|Power Pop|Power Violence|Prog Rock|Progressive Metal|Psychedelic Rock|Psychobilly|Pub Rock|Punk|Rock & Roll|Rock Opera|Rockabilly|Shoegaze|Ska|Skiffle|Sludge Metal|Soft Rock|Southern Rock|Space Rock|Speed Metal|Stoner Rock|Surf|Swamp Pop|Symphonic Rock|Technical Death Metal|Thrash|Viking Metal'),
  ],
  corporate: [
    ...styles('Brass & Military', 'Brass Band|Marches|Military|Pipe & Drum'),
    ...styles("Children's", 'Educational|Nursery Rhymes|Story'),
    ...styles('Classical', 'Baroque|Choral|Classical|Contemporary|Early|Impressionist|Medieval|Modern|Neo-Classical|Neo-Romantic|Opera|Operetta|Oratorio|Post-Modern|Renaissance|Romantic|Twelve-tone'),
    ...styles('Electronic', 'Abstract|Acid Jazz|Ambient|Berlin-School|Dark Ambient|Downtempo|Drone|Dungeon Synth|Electroacoustic|Experimental|Future Jazz|Glitch|Harsh Noise Wall|IDM|Illbient|Jazzdance|Leftfield|Modern Classical|Musique Concrète|Neofolk|New Age|Noise|Sound Collage|Trip Hop|Witch House'),
    ...styles('Folk, World, & Country', "Aboriginal|African|Andalusian Classical|Appalachian Music|Basque Music|Canzone Napoletana|Carnatic|Catalan Music|Celtic|Chinese Classical|Chutney|Cretan|Fado|Folk|Gamelan|Ghazal|Griot|Hawaiian|Hindustani|Indian Classical|Klezmer|Luk Thung|Min'yō|Nhạc Vàng|Nordic|Népzene|Ottoman Classical|Overtone Singing|Pacific|Persian Classical|Phleng Phuea Chiwit|Qawwali|Rebetiko|Romani|Sea Shanties|Éntekhno"),
    ...styles('Jazz', 'Avant-garde Jazz|Big Band|Bop|Cape Jazz|Contemporary Jazz|Cool Jazz|Dixieland|Easy Listening|Free Improvisation|Free Jazz|Fusion|Gypsy Jazz|Hard Bop|Jazz-Funk|Modal|Post Bop|Ragtime|Smooth Jazz|Soul-Jazz|Space-Age|Swing'),
    ...styles('Non-Music', 'Audiobook|Comedy|Dialogue|Education|Erotic|Field Recording|Health-Fitness|Interview|Monolog|Movie Effects|Poetry|Political|Promotional|Public Broadcast|Radioplay|Religious|Sermon|Sound Art|Sound Poetry|Special Effects|Speech|Spoken Word|Technical|Therapy'),
    ...styles('Pop', 'Light Music'),
    ...styles('Rock', 'Lounge'),
    ...styles('Stage & Screen', 'Musical|Score|Soundtrack|Theme'),
  ],
}

const GENRE_BY_LABEL = new Map(
  Object.entries(DISCOGS_GENRE_TABLE).flatMap(([genre, labels]) => labels.map((label) => [label, genre])),
)

export function parseDiscogsLabel(label) {
  const raw = String(label || '')
  const [parent = raw, style = ''] = raw.split('---')
  return { raw, parent, style }
}

// ponytail: a label outside the table (another model) falls back to corporate; add it to the table instead.
export function mapDiscogsLabelToGenre(label) {
  const raw = typeof label === 'string' ? label : label?.raw
  return GENRE_BY_LABEL.get(raw) || 'corporate'
}

export function buildGenreScoreMap() {
  return Object.fromEntries(APP_GENRES.map((genre) => [genre, 0]))
}
