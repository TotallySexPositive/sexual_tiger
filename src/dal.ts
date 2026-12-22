import Database from 'better-sqlite3';
import validator from 'validator';

// --- Row & Domain Types ---

// --- Row & Domain Types ---

export interface SongRow {
    song_id: number;
    name: string;
    hash_id: string;
    source: string;
    num_plays: number;
    last_played: number | null;
    url: string | null;
    is_clip: number;
    duration: number | null;
    added_by: string | number;
}

export type Song = SongRow;

export interface SongListItem {
    song_id: number;
    name: string;
    num_plays: number;
    last_played: number | null;
    is_clip: number;
    duration: number | null;
    username: string;
}

export interface Playlist {
    playlist_id: number;
    name: string;
    num_songs: number;
    created_by: string | number;
}

export interface ImageRecord {
    image_id: number;
    hash_id: string;
    extension: string;
    added_by: string | number;
    source_hash?: string | null;
}

export interface Tag {
    tag_id: number;
    name: string;
    description?: string | null;
}

export interface TagWithCount {
    tag_id: number;
    name: string;
    description: string | null;
    image_count: number;
}

export interface ImageWithMeta {
    image_id: number;
    hash_id: string;
    extension: string;
    added_by: string;
    uploader_username: string | null;
    tag_count: number;
}

export interface ImageContributor {
    member_id: string;
    username: string | null;
    image_count: number;
}

export interface ImageLibraryStats {
    totalImages: number;
    totalTags: number;
    activeTagCount: number;
    emptyTagCount: number;
}

export type TagSortField = 'name' | 'image_count' | 'tag_id';

export interface ImageTag {
    image_tag_id: number;
    tag_id: number;
    image_id: number;
}

export interface AccessRecord {
    user_id: string;
    command: string;
    is_allowed: number;
    set_by: string;
    added_at: number;
}

export interface CommandRecord {
    command: string;
    default_access: number;
}

export interface MemberRecord {
    member_id: string;
    username: string;
    added_at?: number;
}

export type SongIdentifierType = 'song_id' | 'hash_id' | 'name' | 'url';
export type PlaylistIdentifierType = 'playlist_id' | 'name';
export type ImageIdentifierType = 'image_id' | 'hash_id';
export type SortDirection = 'ASC' | 'DESC' | string;
export type SongSortField = 'song_id' | 'name' | 'duration' | 'num_plays';
export type PlaylistSortField = 'playlist_id' | 'name' | 'num_songs';

export type DalResult<K extends string, V> = {
    err?: Error;
} & Record<K, V | undefined>;

export type RunDalResult = DalResult<'info', Database.RunResult>;

// --- Constants ---

const SONG_TABLE = 'song';
const PLAYLIST_TABLE = 'playlist';
const PLAYLIST_SONG_TABLE = 'playlist_song';
const IMAGE_TABLE = 'image';
const TAG_TABLE = 'tag';
const IMAGE_TAG_TABLE = 'image_tag';
const ACCESS_TABLE = 'access';
const COMMAND_TABLE = 'command';
const MEMBER_TABLE = 'member';

const SONG_FIELDS =
    'song.song_id, song.name, song.hash_id, song.source, song.num_plays, song.last_played, song.url, song.is_clip, song.duration, song.added_by ';
const PLAYLIST_FIELDS =
    'playlist.playlist_id, playlist.name, playlist.num_songs, playlist.created_by ';
const IMAGE_FIELDS =
    'image.image_id, image.hash_id, image.extension, image.added_by, image.source_hash ';
const TAG_FIELDS = 'tag.tag_id, tag.name, tag.description ';
const IMAGE_TAG_FIELDS =
    'image_tag.image_tag_id, image_tag.tag_id, image_tag.image_id ';
const ACCESS_FIELDS =
    'access.user_id, access.command, access.is_allowed, access.set_by, access.added_at ';
const COMMAND_FIELDS = 'command.command, command.default_access ';

const DB = new Database(process.env.SQLITE_DB_PATH || 'playlists.sql');
DB.pragma('foreign_keys = ON;');
DB.pragma('journal_mode = WAL');

function ensureImageSourceHashColumn(): void {
    try {
        const columns = DB.prepare(`PRAGMA table_info(${IMAGE_TABLE})`).all() as Array<{ name: string }>;
        if (columns.length > 0 && !columns.some((c) => c.name === 'source_hash')) {
            DB.exec(`ALTER TABLE ${IMAGE_TABLE} ADD COLUMN source_hash TEXT;`);
            DB.exec(`CREATE INDEX IF NOT EXISTS image_source_hash ON ${IMAGE_TABLE} (source_hash);`);
        }
    } catch (err) {
        console.error('Failed to ensure image.source_hash column:', err);
    }
}
ensureImageSourceHashColumn();

// --- Helpers ---

const toError = (err: unknown): Error =>
    err instanceof Error ? err : new Error(String(err));

export const isInt = (value: unknown): boolean => {
    if (value === null || value === undefined || typeof value === 'boolean') {
        return false;
    }
    return /^-?[0-9]+$/.test(String(value));
};

// --- Songs ---

export const findSongById = (song_id: number | string): DalResult<'song', Song> => {
    if (!isInt(song_id)) {
        return { err: new Error('song_id must be an integer.'), song: undefined };
    }
    const query = `SELECT ${SONG_FIELDS} FROM ${SONG_TABLE} WHERE song_id = ?`;
    try {
        return { err: undefined, song: DB.prepare(query).get(song_id) as Song | undefined };
    } catch (err: unknown) {
        const error = toError(err);
        console.log(`findSongById song_id: ${song_id} \nError: `);
        console.error(error);
        return { err: error, song: undefined };
    }
};

export const findSongByHashId = (hash_id: string): DalResult<'song', Song> => {
    const query = `SELECT ${SONG_FIELDS} FROM ${SONG_TABLE} WHERE hash_id = ?`;
    try {
        return { err: undefined, song: DB.prepare(query).get(hash_id) as Song | undefined };
    } catch (err: unknown) {
        const error = toError(err);
        console.log(`findSongByHashId song_id: ${hash_id} \nError: `);
        console.error(error);
        return { err: error, song: undefined };
    }
};

export const findSongByName = (name: string): DalResult<'song', Song> => {
    if (isInt(name)) {
        return { err: new Error('name must NOT be an integer.'), song: undefined };
    }
    const query = `SELECT ${SONG_FIELDS} FROM ${SONG_TABLE} WHERE name = ?`;
    try {
        return { err: undefined, song: DB.prepare(query).get(name) as Song | undefined };
    } catch (err: unknown) {
        const error = toError(err);
        console.log(`findSongByName name: ${name} \nError: `);
        console.error(error);
        return { err: error, song: undefined };
    }
};

export const findSongByUrl = (url: string): DalResult<'song', Song> => {
    const query = `SELECT ${SONG_FIELDS} FROM ${SONG_TABLE} WHERE url = ?`;
    try {
        return { err: undefined, song: DB.prepare(query).get(url) as Song | undefined };
    } catch (err: unknown) {
        const error = toError(err);
        console.log(`findSongByUrl url: ${url} \nError: `);
        console.error(error);
        return { err: error, song: undefined };
    }
};

export const findSongByIdentifier = (
    identifier: string | number,
    identifier_type: SongIdentifierType | null = null
): DalResult<'song', Song> => {
    const valid_identifiers: SongIdentifierType[] = ['song_id', 'hash_id', 'name', 'url'];
    const idStr = String(identifier);

    if (identifier_type === null) {
        if (isInt(identifier)) {
            return findSongById(identifier);
        } else if (validator.isMD5(idStr)) {
            return findSongByHashId(idStr);
        } else if (validator.isURL(idStr)) {
            return findSongByUrl(idStr);
        } else {
            return findSongByName(idStr);
        }
    }

    if (!valid_identifiers.includes(identifier_type)) {
        return {
            err: new Error(`Invalid identifier_type passed. Valid types: ${valid_identifiers.join(', ')}.`),
            song: undefined,
        };
    }

    switch (identifier_type) {
        case 'song_id':
            return findSongById(identifier);
        case 'hash_id':
            return findSongByHashId(idStr);
        case 'name':
            return findSongByName(idStr);
        case 'url':
            return findSongByUrl(idStr);
    }
};

// --- Playlists ---

export const findPlaylistById = (
    playlist_id: number | string
): DalResult<'playlist', Playlist> => {
    if (!isInt(playlist_id)) {
        return { err: new Error('playlist_id must be an integer.'), playlist: undefined };
    }
    const query = `SELECT ${PLAYLIST_FIELDS} FROM ${PLAYLIST_TABLE} WHERE playlist_id = ?`;
    try {
        return {
            err: undefined,
            playlist: DB.prepare(query).get(playlist_id) as Playlist | undefined,
        };
    } catch (err: unknown) {
        const error = toError(err);
        console.log(`findPlaylistById playlist_id: ${playlist_id} \nError: `);
        console.error(error);
        return { err: error, playlist: undefined };
    }
};

export const findPlaylistByName = (name: string): DalResult<'playlist', Playlist> => {
    const query = `SELECT ${PLAYLIST_FIELDS} FROM ${PLAYLIST_TABLE} WHERE name = ?`;
    try {
        return {
            err: undefined,
            playlist: DB.prepare(query).get(name) as Playlist | undefined,
        };
    } catch (err: unknown) {
        const error = toError(err);
        console.log(`findPlaylistByName name: ${name}\nError: `);
        console.error(error);
        return { err: error, playlist: undefined };
    }
};

export const findPlaylistByIdentifier = (
    identifier: string | number,
    identifier_type: PlaylistIdentifierType | null = null
): DalResult<'playlist', Playlist> => {
    const valid_identifiers: PlaylistIdentifierType[] = ['playlist_id', 'name'];

    if (identifier_type === null) {
        if (isInt(identifier)) {
            return findPlaylistById(identifier);
        } else {
            return findPlaylistByName(String(identifier));
        }
    }

    if (!valid_identifiers.includes(identifier_type)) {
        return {
            err: new Error(`Invalid identifier_type passed. Valid types: ${valid_identifiers.join(', ')}.`),
            playlist: undefined,
        };
    }

    switch (identifier_type) {
        case 'playlist_id':
            return findPlaylistById(identifier);
        case 'name':
            return findPlaylistByName(String(identifier));
    }
};

const getSongsByPlaylist = (
    search_field: PlaylistIdentifierType,
    id: string | number
): DalResult<'songs', Song[]> => {
    const query = `
        SELECT ${SONG_FIELDS}
        FROM ${PLAYLIST_SONG_TABLE}
        JOIN ${SONG_TABLE} USING (song_id)
        JOIN ${PLAYLIST_TABLE} USING (playlist_id)
        WHERE playlist.${search_field} = ?
    `;
    try {
        return { err: undefined, songs: DB.prepare(query).all(id) as Song[] };
    } catch (err: unknown) {
        const error = toError(err);
        console.log(`getSongsByPlaylist: search_field: ${search_field} id: ${id} \nError: `);
        console.error(error);
        return { err: error, songs: undefined };
    }
};

export const getSongsByPlaylistIdentifier = (
    identifier: string | number,
    identifier_type: PlaylistIdentifierType | null = null
): DalResult<'songs', Song[]> => {
    const valid_identifiers: PlaylistIdentifierType[] = ['playlist_id', 'name'];

    if (identifier_type === null) {
        if (isInt(identifier)) {
            return getSongsByPlaylist('playlist_id', identifier);
        } else {
            return getSongsByPlaylist('name', identifier);
        }
    }

    if (!valid_identifiers.includes(identifier_type)) {
        return {
            err: new Error(`Invalid identifier_type passed. Valid types: ${valid_identifiers.join(', ')}.`),
            songs: undefined,
        };
    }

    return getSongsByPlaylist(identifier_type, identifier);
};

export const createPlaylist = (name: string, user_id: string | number): RunDalResult => {
    const query = `INSERT INTO ${PLAYLIST_TABLE} (name, created_by) VALUES (?, ?)`;
    try {
        return { err: undefined, info: DB.prepare(query).run(name, user_id) };
    } catch (err: unknown) {
        const error = toError(err);
        if (!error.message.includes('UNIQUE')) {
            console.log(`createPlaylist: name: ${name}  user_id: ${user_id} \nError: `);
            console.error(error);
        }
        return { err: error, info: undefined };
    }
};

export const deletePlaylistById = (playlist_id: number | string): RunDalResult => {
    const query = `DELETE FROM ${PLAYLIST_TABLE} WHERE playlist_id = ?`;
    try {
        return { err: undefined, info: DB.prepare(query).run(playlist_id) };
    } catch (err: unknown) {
        const error = toError(err);
        console.log(`deletePlaylist: playlist_id: ${playlist_id} \nError: `);
        console.error(error);
        return { err: error, info: undefined };
    }
};

export const addToPlaylist = (
    playlist_id: number | string,
    song_id: number | string
): RunDalResult => {
    if (!isInt(playlist_id) || !isInt(song_id)) {
        return {
            err: new Error('playlist_id and song_id must be integers.'),
            info: undefined,
        };
    }
    const query = 'INSERT INTO playlist_song (playlist_id, song_id) VALUES (?, ?)';
    try {
        return { err: undefined, info: DB.prepare(query).run(playlist_id, song_id) };
    } catch (err: unknown) {
        const error = toError(err);
        console.log(`addToPlaylist: playlist_id: ${playlist_id} song_id: ${song_id} \nError: `);
        console.error(error);
        return { err: error, info: undefined };
    }
};

export const removeFromPlaylist = (
    playlist_id: number | string,
    song_id: number | string
): RunDalResult => {
    if (!isInt(playlist_id) || !isInt(song_id)) {
        return {
            err: new Error('playlist_id and song_id must be integers.'),
            info: undefined,
        };
    }

    const query = `
        DELETE FROM playlist_song
        WHERE relation_id IN (
            SELECT relation_id
            FROM playlist_song
            WHERE playlist_id = ? AND song_id = ?
            ORDER BY relation_id DESC
            LIMIT 1
        )`;
    try {
        return { err: undefined, info: DB.prepare(query).run(playlist_id, song_id) };
    } catch (err: unknown) {
        const error = toError(err);
        console.log(`removeFromPlaylist: playlist_id: ${playlist_id} song_id: ${song_id} \nError: `);
        console.error(error);
        return { err: error, info: undefined };
    }
};

// --- Sorting & Search ---

const VALID_SONG_SORT_FIELDS: Record<SongSortField, string> = {
    song_id: 'song_id',
    name: 'name COLLATE NOCASE',
    duration: 'COALESCE(duration, 0)',
    num_plays: 'COALESCE(num_plays, 0)',
};

const VALID_PLAYLIST_SORT_FIELDS: Record<PlaylistSortField, string> = {
    playlist_id: 'playlist_id',
    name: 'name COLLATE NOCASE',
    num_songs: 'COALESCE(num_songs, 0)',
};

const buildOrderBy = <T extends string>(
    validFields: Record<T, string>,
    defaultField: T,
    sortField: string = defaultField,
    sortDirection: SortDirection = 'ASC'
): string => {
    const isValid = Object.prototype.hasOwnProperty.call(validFields, sortField);
    const resolvedField = (isValid ? sortField : defaultField) as T;
    const column = validFields[resolvedField];
    const direction = String(sortDirection).toUpperCase() === 'DESC' ? 'DESC' : 'ASC';
    if (resolvedField === defaultField) {
        return `${column} ${direction}`;
    }
    return `${column} ${direction}, ${defaultField} ASC`;
};

export const getPlaylists = (
    sort_field: PlaylistSortField = 'playlist_id',
    sort_direction: SortDirection = 'ASC'
): DalResult<'playlists', Playlist[]> => {
    const orderBy = buildOrderBy(VALID_PLAYLIST_SORT_FIELDS, 'playlist_id', sort_field, sort_direction);
    const query = `SELECT ${PLAYLIST_FIELDS} FROM ${PLAYLIST_TABLE} ORDER BY ${orderBy}`;
    try {
        return { err: undefined, playlists: DB.prepare(query).all() as Playlist[] };
    } catch (err: unknown) {
        const error = toError(err);
        console.log(`getPlaylists: \nError: `);
        console.error(error);
        return { err: error, playlists: undefined };
    }
};

export const searchForPlaylists = (
    name: string,
    max_playlists: number | null = null,
    sort_field: PlaylistSortField = 'playlist_id',
    sort_direction: SortDirection = 'ASC'
): DalResult<'playlists', Playlist[]> => {
    if (!name || name.trim() === '') {
        return { err: new Error('search term must not be blank.'), playlists: undefined };
    }

    const clauses: string[] = [];
    const prepped_args: (string | number)[] = [];
    const args = name.split(' ').filter((word) => word.trim() !== '');

    args.forEach((arg) => {
        clauses.push('name LIKE ?');
        prepped_args.push(`%${arg}%`);
    });

    const prepped_statement = clauses.join(' AND ');
    const orderBy = buildOrderBy(VALID_PLAYLIST_SORT_FIELDS, 'playlist_id', sort_field, sort_direction);

    let query = `SELECT ${PLAYLIST_FIELDS} FROM ${PLAYLIST_TABLE} WHERE ${prepped_statement} ORDER BY ${orderBy}`;
    if (max_playlists !== null && max_playlists !== undefined) {
        query += ' LIMIT ?';
        prepped_args.push(max_playlists);
    }

    try {
        return { err: undefined, playlists: DB.prepare(query).all(...prepped_args) as Playlist[] };
    } catch (err: unknown) {
        const error = toError(err);
        console.log(`searchForPlaylists: \nError: `);
        console.error(error);
        return { err: error, playlists: undefined };
    }
};

export const searchForSongs = (
    name: string,
    max_songs: number | null = 10,
    sort_field: SongSortField = 'song_id',
    sort_direction: SortDirection = 'ASC'
): DalResult<'songs', Song[]> => {
    if (!name || name.trim() === '') {
        return { err: new Error('search term must not be blank.'), songs: undefined };
    }

    const clauses: string[] = [];
    const prepped_args: (string | number)[] = [];
    const args = name.split(' ').filter((word) => word.trim() !== '');

    args.forEach((arg) => {
        clauses.push('name LIKE ?');
        prepped_args.push(`%${arg}%`);
    });

    const prepped_statement = clauses.join(' AND ');
    const orderBy = buildOrderBy(VALID_SONG_SORT_FIELDS, 'song_id', sort_field, sort_direction);

    let query = `SELECT ${SONG_FIELDS} FROM ${SONG_TABLE} WHERE ${prepped_statement} ORDER BY ${orderBy}`;
    if (max_songs !== null && max_songs !== undefined) {
        query += ' LIMIT ?';
        prepped_args.push(max_songs);
    }

    try {
        return { err: undefined, songs: DB.prepare(query).all(...prepped_args) as Song[] };
    } catch (err: unknown) {
        const error = toError(err);
        console.log(`searchForSongs: \nError: `);
        console.error(error);
        return { err: error, songs: undefined };
    }
};

export const getAllSongs = (
    sort_field: SongSortField = 'song_id',
    sort_direction: SortDirection = 'ASC'
): DalResult<'songs', Song[]> => {
    const orderBy = buildOrderBy(VALID_SONG_SORT_FIELDS, 'song_id', sort_field, sort_direction);
    const query = `SELECT ${SONG_FIELDS} FROM ${SONG_TABLE} ORDER BY ${orderBy}`;
    try {
        return { err: undefined, songs: DB.prepare(query).all() as Song[] };
    } catch (err: unknown) {
        const error = toError(err);
        console.log(`getAllSongs: \nError: `);
        console.error(error);
        return { err: error, songs: undefined };
    }
};

export const getSongListData = (): DalResult<'songs', SongListItem[]> => {
    const query = `
        SELECT song.song_id, song.name, song.num_plays, song.last_played, song.is_clip, song.duration, member.username
        FROM ${SONG_TABLE}
        JOIN ${MEMBER_TABLE} ON (song.added_by = member.member_id)`;
    try {
        return { err: undefined, songs: DB.prepare(query).all() as SongListItem[] };
    } catch (err: unknown) {
        const error = toError(err);
        console.log(`getSongListData: \nError: `);
        console.error(error);
        return { err: error, songs: undefined };
    }
};

export const insertIntoSongs = (
    hash_id: string,
    name: string,
    source: string,
    url: string | null = null,
    user_id: string | number
): RunDalResult => {
    if (isInt(name)) {
        return { err: new Error('song name must not be an integer.'), info: undefined };
    }
    const query = 'INSERT INTO song (hash_id, name, source, url, added_by) VALUES (?, ?, ?, ?, ?)';
    try {
        return { err: undefined, info: DB.prepare(query).run(hash_id, name, source, url, user_id) };
    } catch (err: unknown) {
        const error = toError(err);
        console.log(`insertIntoSongs: \nError: `);
        console.error(error);
        return { err: error, info: undefined };
    }
};

export const getPlaylistsWithSong = (
    identifier: string | number
): DalResult<'playlists', Playlist[]> => {
    const { err: s_err, song } = findSongByIdentifier(identifier);
    if (s_err) {
        console.error(s_err);
        return { err: s_err, playlists: undefined };
    }
    if (song === undefined) {
        return { err: new Error('There is no song by that identifier'), playlists: undefined };
    }

    const query = `SELECT DISTINCT ${PLAYLIST_FIELDS} FROM ${PLAYLIST_TABLE} JOIN ${PLAYLIST_SONG_TABLE} USING (playlist_id) WHERE song_id = ?`;
    try {
        return { err: undefined, playlists: DB.prepare(query).all(song.song_id) as Playlist[] };
    } catch (err: unknown) {
        return { err: toError(err), playlists: undefined };
    }
};

export const deleteSongById = (song_id: number | string): RunDalResult => {
    if (!isInt(song_id)) {
        return { err: new Error('song_id must be an integer.'), info: undefined };
    }
    const query = 'DELETE FROM song WHERE song_id = ?';
    try {
        return { err: undefined, info: DB.prepare(query).run(song_id) };
    } catch (err: unknown) {
        const error = toError(err);
        if (!error.message.includes('FOREIGN KEY')) {
            console.log(`deleteSongById: \nError: `);
            console.error(error);
        }
        return { err: error, info: undefined };
    }
};

export const incrementNumPlays = (song_id: number | string): RunDalResult => {
    if (!isInt(song_id)) {
        return { err: new Error('song_id must be an integer.'), info: undefined };
    }
    const query = `UPDATE ${SONG_TABLE} SET num_plays = num_plays + 1, last_played = strftime('%s','now') WHERE song_id = ?`;
    try {
        return { err: undefined, info: DB.prepare(query).run(song_id) };
    } catch (err: unknown) {
        const error = toError(err);
        console.log(`incrementNumPlays: \nError: `);
        console.error(error);
        return { err: error, info: undefined };
    }
};

export const updateSong = (song: Pick<Song, 'song_id' | 'name' | 'duration'> & { is_clip?: number }): RunDalResult => {
    const query = 'UPDATE song SET name = :name, is_clip = :is_clip, duration = :duration WHERE song_id = :song_id;';
    const is_clip = song.duration !== null && song.duration <= global.clip_length ? 1 : 0;
    try {
        return {
            err: undefined,
            info: DB.prepare(query).run({
                name: song.name,
                is_clip,
                duration: song.duration,
                song_id: song.song_id,
            }),
        };
    } catch (err: unknown) {
        const error = toError(err);
        console.log(`updateSongById: \nError: `);
        console.error(error);
        return { err: error, info: undefined };
    }
};

export const getTopSongs = (num_songs = 5): DalResult<'songs', Song[]> => {
    const query = `SELECT ${SONG_FIELDS} FROM ${SONG_TABLE} ORDER BY num_plays DESC LIMIT ?`;
    try {
        return { err: undefined, songs: DB.prepare(query).all(num_songs) as Song[] };
    } catch (err: unknown) {
        return { err: toError(err), songs: undefined };
    }
};

export const getRecentSongs = (limit = 50): DalResult<'songs', Song[]> => {
    const query = `SELECT ${SONG_FIELDS} FROM ${SONG_TABLE} ORDER BY song_id DESC LIMIT ?`;
    try {
        return { err: undefined, songs: DB.prepare(query).all(limit) as Song[] };
    } catch (err: unknown) {
        return { err: toError(err), songs: undefined };
    }
};

// --- Images & Tags ---

export const insertIntoImages = (
    hash: string,
    ext: string,
    user_id: string | number,
    source_hash: string | null = null
): RunDalResult => {
    const query = `INSERT INTO ${IMAGE_TABLE} (hash_id, extension, added_by, source_hash) VALUES (?, ?, ?, ?)`;
    try {
        return { err: undefined, info: DB.prepare(query).run(hash, ext, user_id, source_hash) };
    } catch (err: unknown) {
        const error = toError(err);
        console.log(`insertIntoImages: \nError: `);
        console.error(error);
        return { err: error, info: undefined };
    }
};

export const findImageBySourceHash = (
    source_hash: string
): DalResult<'image', ImageRecord> => {
    const query = `SELECT ${IMAGE_FIELDS} FROM ${IMAGE_TABLE} WHERE LOWER(source_hash) = LOWER(?) LIMIT 1`;
    try {
        return {
            err: undefined,
            image: DB.prepare(query).get(source_hash) as ImageRecord | undefined,
        };
    } catch (err: unknown) {
        const error = toError(err);
        console.log(`findImageBySourceHash source_hash: ${source_hash} \nError: `);
        console.error(error);
        return { err: error, image: undefined };
    }
};

export const findImageById = (image_id: number | string): DalResult<'image', ImageRecord> => {
    if (!isInt(image_id)) {
        return { err: new Error('image_id must be an integer.'), image: undefined };
    }
    const query = `SELECT ${IMAGE_FIELDS} FROM ${IMAGE_TABLE} WHERE image_id = ?`;
    try {
        return {
            err: undefined,
            image: DB.prepare(query).get(image_id) as ImageRecord | undefined,
        };
    } catch (err: unknown) {
        const error = toError(err);
        console.log(`findImageById image_id: ${image_id} \nError: `);
        console.error(error);
        return { err: error, image: undefined };
    }
};

export const findImageByHashId = (hash_id: string): DalResult<'image', ImageRecord> => {
    const query = `SELECT ${IMAGE_FIELDS} FROM ${IMAGE_TABLE} WHERE LOWER(hash_id) = LOWER(?)`;
    try {
        return {
            err: undefined,
            image: DB.prepare(query).get(hash_id) as ImageRecord | undefined,
        };
    } catch (err: unknown) {
        const error = toError(err);
        console.log(`findImageByHashId hash_id: ${hash_id} \nError: `);
        console.error(error);
        return { err: error, image: undefined };
    }
};

export const findImageByIdentifier = (
    identifier: string | number,
    identifier_type: ImageIdentifierType | null = null
): DalResult<'image', ImageRecord> => {
    const valid_identifiers: ImageIdentifierType[] = ['image_id', 'hash_id'];
    const idStr = String(identifier);

    if (identifier_type === null) {
        if (isInt(identifier)) {
            return findImageById(identifier);
        } else if (validator.isMD5(idStr)) {
            return findImageByHashId(idStr);
        } else {
            return { err: new Error('Invalid identifier'), image: undefined };
        }
    }

    if (!valid_identifiers.includes(identifier_type)) {
        return {
            err: new Error(`Invalid identifier_type passed. Valid types: ${valid_identifiers.join(', ')}.`),
            image: undefined,
        };
    }

    switch (identifier_type) {
        case 'image_id':
            return findImageById(identifier);
        case 'hash_id':
            return findImageByHashId(idStr);
    }
};

export const deleteImageById = (image_id: number | string): RunDalResult => {
    const query = `DELETE FROM ${IMAGE_TABLE} WHERE image_id = ?`;
    try {
        return { err: undefined, info: DB.prepare(query).run(image_id) };
    } catch (err: unknown) {
        const error = toError(err);
        console.log(`deleteImageById: image_id: ${image_id} \nError: `);
        console.error(error);
        return { err: error, info: undefined };
    }
};

export const getRandomImageByTag = (
    tag_id: number | string,
    exclude_image_id?: number
): DalResult<'image', ImageRecord> => {
    const filteredQuery = `
        SELECT ${IMAGE_FIELDS}
        FROM ${IMAGE_TABLE}
        JOIN ${IMAGE_TAG_TABLE} USING (image_id)
        WHERE tag_id = ? AND ${IMAGE_TABLE}.image_id != ?
        ORDER BY RANDOM()
        LIMIT 1
    `;
    const query = `
        SELECT ${IMAGE_FIELDS}
        FROM ${IMAGE_TABLE}
        JOIN ${IMAGE_TAG_TABLE} USING (image_id)
        WHERE tag_id = ?
        ORDER BY RANDOM()
        LIMIT 1
    `;
    try {
        if (exclude_image_id !== undefined) {
            const img = DB.prepare(filteredQuery).get(tag_id, exclude_image_id) as ImageRecord | undefined;
            if (img !== undefined) {
                return { err: undefined, image: img };
            }
        }
        const img = DB.prepare(query).get(tag_id) as ImageRecord | undefined;
        return { err: undefined, image: img };
    } catch (err: unknown) {
        const error = toError(err);
        console.log(`getRandomImageByTag tag: ${tag_id} \nError: `);
        console.error(error);
        return { err: error, image: undefined };
    }
};

export const findTagById = (tag_id: number | string): DalResult<'tag', Tag> => {
    if (!isInt(tag_id)) {
        return { err: new Error('tag_id must be an integer.'), tag: undefined };
    }
    const query = `SELECT ${TAG_FIELDS} FROM ${TAG_TABLE} WHERE tag_id = ?`;
    try {
        return { err: undefined, tag: DB.prepare(query).get(tag_id) as Tag | undefined };
    } catch (err: unknown) {
        const error = toError(err);
        console.log(`findTagById tag_id: ${tag_id} \nError: `);
        console.error(error);
        return { err: error, tag: undefined };
    }
};

export const findTagByName = (name: string): DalResult<'tag', Tag> => {
    if (isInt(name)) {
        return { err: new Error('name must NOT be an integer.'), tag: undefined };
    }
    const query = `SELECT ${TAG_FIELDS} FROM ${TAG_TABLE} WHERE LOWER(name) = LOWER(?)`;
    try {
        return { err: undefined, tag: DB.prepare(query).get(name) as Tag | undefined };
    } catch (err: unknown) {
        const error = toError(err);
        console.log(`findTagByName name: ${name} \nError: `);
        console.error(error);
        return { err: error, tag: undefined };
    }
};

export const findTagsByNames = (names: string[]): DalResult<'tags', Tag[]> => {
    if (names.length === 0) {
        return { err: undefined, tags: [] };
    }
    const term_clauses = names.map(() => 'LOWER(name) = LOWER(?)');
    const where = term_clauses.join(' OR ');
    const query = `SELECT ${TAG_FIELDS} FROM ${TAG_TABLE} WHERE ${where}`;

    try {
        return { err: undefined, tags: DB.prepare(query).all(...names) as Tag[] };
    } catch (err: unknown) {
        const error = toError(err);
        console.log('names:', names);
        console.error('Error: ', error);
        return { err: error, tags: undefined };
    }
};

const VALID_TAG_SORT_FIELDS: Record<TagSortField, string> = {
    name: 'tag.name COLLATE NOCASE',
    image_count: 'image_count',
    tag_id: 'tag.tag_id',
};

export const getAllTagsWithCounts = (
    sort_field: TagSortField = 'name',
    sort_direction: SortDirection = 'ASC'
): DalResult<'tags', TagWithCount[]> => {
    const orderBy = buildOrderBy(VALID_TAG_SORT_FIELDS, 'name', sort_field, sort_direction);
    const resolvedOrderBy = orderBy.replace(/, name ASC$/, ', tag.name COLLATE NOCASE ASC');
    const query = `
        SELECT tag.tag_id, tag.name, tag.description, COUNT(image_tag.image_id) AS image_count
        FROM ${TAG_TABLE}
        LEFT JOIN ${IMAGE_TAG_TABLE} ON tag.tag_id = image_tag.tag_id
        GROUP BY tag.tag_id
        ORDER BY ${resolvedOrderBy}
    `;
    try {
        return { err: undefined, tags: DB.prepare(query).all() as TagWithCount[] };
    } catch (err: unknown) {
        const error = toError(err);
        console.error('getAllTagsWithCounts error:', error);
        return { err: error, tags: undefined };
    }
};

export const getPopulatedTags = (): DalResult<'tags', TagWithCount[]> => {
    const query = `
        SELECT tag.tag_id, tag.name, tag.description, COUNT(image_tag.image_id) AS image_count
        FROM ${TAG_TABLE}
        JOIN ${IMAGE_TAG_TABLE} ON tag.tag_id = image_tag.tag_id
        GROUP BY tag.tag_id
        HAVING COUNT(image_tag.image_id) > 0
        ORDER BY tag.name COLLATE NOCASE ASC
    `;
    try {
        return { err: undefined, tags: DB.prepare(query).all() as TagWithCount[] };
    } catch (err: unknown) {
        const error = toError(err);
        console.error('getPopulatedTags error:', error);
        return { err: error, tags: undefined };
    }
};

export const searchTagsWithCounts = (
    term: string,
    sort_field: TagSortField = 'name',
    sort_direction: SortDirection = 'ASC'
): DalResult<'tags', TagWithCount[]> => {
    const trimmed = term.trim();
    if (!trimmed) {
        return getAllTagsWithCounts(sort_field, sort_direction);
    }
    const orderBy = buildOrderBy(VALID_TAG_SORT_FIELDS, 'name', sort_field, sort_direction);
    const resolvedOrderBy = orderBy.replace(/, name ASC$/, ', tag.name COLLATE NOCASE ASC');
    const query = `
        SELECT tag.tag_id, tag.name, tag.description, COUNT(image_tag.image_id) AS image_count
        FROM ${TAG_TABLE}
        LEFT JOIN ${IMAGE_TAG_TABLE} ON tag.tag_id = image_tag.tag_id
        WHERE LOWER(tag.name) LIKE LOWER(?) ESCAPE '\\'
        GROUP BY tag.tag_id
        ORDER BY ${resolvedOrderBy}
    `;
    const escaped = trimmed.replace(/[\\%_]/g, '\\$&');
    try {
        return { err: undefined, tags: DB.prepare(query).all(`%${escaped}%`) as TagWithCount[] };
    } catch (err: unknown) {
        const error = toError(err);
        console.error('searchTagsWithCounts error:', error);
        return { err: error, tags: undefined };
    }
};

export const createTag = (name: string, description: string | null = null): RunDalResult => {
    const query = `INSERT INTO ${TAG_TABLE} (name, description) VALUES (?, ?)`;
    try {
        return { err: undefined, info: DB.prepare(query).run(name, description) };
    } catch (err: unknown) {
        const error = toError(err);
        if (!error.message.includes('UNIQUE')) {
            console.log(`createTag: name: ${name} \nError: `);
            console.error(error);
        }
        return { err: error, info: undefined };
    }
};

export const updateTagDescription = (
    tag_id: number | string,
    description: string | null
): RunDalResult => {
    if (!isInt(tag_id)) {
        return { err: new Error('tag_id must be an integer.'), info: undefined };
    }
    const query = `UPDATE ${TAG_TABLE} SET description = ? WHERE tag_id = ?`;
    try {
        return { err: undefined, info: DB.prepare(query).run(description, tag_id) };
    } catch (err: unknown) {
        const error = toError(err);
        console.error('updateTagDescription error:', error);
        return { err: error, info: undefined };
    }
};

export const deleteTagById = (tag_id: number | string): RunDalResult => {
    if (!isInt(tag_id)) {
        return { err: new Error('tag_id must be an integer.'), info: undefined };
    }
    const query = `DELETE FROM ${TAG_TABLE} WHERE tag_id = ?`;
    try {
        return { err: undefined, info: DB.prepare(query).run(tag_id) };
    } catch (err: unknown) {
        const error = toError(err);
        console.error('deleteTagById error:', error);
        return { err: error, info: undefined };
    }
};

export const getTagsForImage = (image_id: number | string): DalResult<'tags', Tag[]> => {
    if (!isInt(image_id)) {
        return { err: new Error('image_id must be an integer.'), tags: undefined };
    }
    const query = `
        SELECT ${TAG_FIELDS}
        FROM ${TAG_TABLE}
        JOIN ${IMAGE_TAG_TABLE} ON tag.tag_id = image_tag.tag_id
        WHERE image_tag.image_id = ?
        ORDER BY tag.name COLLATE NOCASE ASC
    `;
    try {
        return { err: undefined, tags: DB.prepare(query).all(image_id) as Tag[] };
    } catch (err: unknown) {
        const error = toError(err);
        console.error('getTagsForImage error:', error);
        return { err: error, tags: undefined };
    }
};

export const replaceImageTags = (
    image_id: number | string,
    tag_ids: (number | string)[]
): RunDalResult => {
    if (!isInt(image_id)) {
        return { err: new Error('image_id must be an integer.'), info: undefined };
    }
    const uniqueTagIds = [...new Set(tag_ids.map((id) => Number(id)))];
    const deleteStmt = DB.prepare(`DELETE FROM ${IMAGE_TAG_TABLE} WHERE image_id = ?`);
    const insertStmt = DB.prepare(
        `INSERT OR IGNORE INTO ${IMAGE_TAG_TABLE} (image_id, tag_id) VALUES (?, ?)`
    );
    const tx = DB.transaction((imgId: number | string, ids: number[]): Database.RunResult => {
        const delInfo = deleteStmt.run(imgId);
        let lastInfo: Database.RunResult = delInfo;
        for (const tId of ids) {
            lastInfo = insertStmt.run(imgId, tId);
        }
        return lastInfo;
    });
    try {
        return { err: undefined, info: tx(image_id, uniqueTagIds) };
    } catch (err: unknown) {
        const error = toError(err);
        console.error('replaceImageTags error:', error);
        return { err: error, info: undefined };
    }
};

export const findImageByHashPrefix = (prefix: string): DalResult<'image', ImageRecord> => {
    const cleaned = prefix.trim().toLowerCase().replace(/\.[^/.]+$/, '');
    if (!/^[a-f0-9]{6,32}$/i.test(cleaned)) {
        return { err: undefined, image: undefined };
    }
    if (cleaned.length === 32) {
        return findImageByHashId(cleaned);
    }
    const query = `SELECT ${IMAGE_FIELDS} FROM ${IMAGE_TABLE} WHERE LOWER(hash_id) LIKE ? LIMIT 1`;
    try {
        return {
            err: undefined,
            image: DB.prepare(query).get(`${cleaned}%`) as ImageRecord | undefined,
        };
    } catch (err: unknown) {
        const error = toError(err);
        console.error('findImageByHashPrefix error:', error);
        return { err: error, image: undefined };
    }
};

export const getImageWithMeta = (
    image_id: number | string
): DalResult<'image', ImageWithMeta> => {
    if (!isInt(image_id)) {
        return { err: new Error('image_id must be an integer.'), image: undefined };
    }
    const query = `
        SELECT
            image.image_id,
            image.hash_id,
            image.extension,
            CAST(image.added_by AS TEXT) AS added_by,
            member.username AS uploader_username,
            COUNT(image_tag.tag_id) AS tag_count
        FROM ${IMAGE_TABLE}
        LEFT JOIN ${MEMBER_TABLE} ON CAST(image.added_by AS TEXT) = CAST(member.member_id AS TEXT)
        LEFT JOIN ${IMAGE_TAG_TABLE} ON image.image_id = image_tag.image_id
        WHERE image.image_id = ?
        GROUP BY image.image_id
    `;
    try {
        return { err: undefined, image: DB.prepare(query).get(image_id) as ImageWithMeta | undefined };
    } catch (err: unknown) {
        const error = toError(err);
        console.error('getImageWithMeta error:', error);
        return { err: error, image: undefined };
    }
};

export const getImagesByTagId = (
    tag_id: number | string
): DalResult<'images', ImageWithMeta[]> => {
    if (!isInt(tag_id)) {
        return { err: new Error('tag_id must be an integer.'), images: undefined };
    }
    const query = `
        SELECT
            image.image_id,
            image.hash_id,
            image.extension,
            CAST(image.added_by AS TEXT) AS added_by,
            member.username AS uploader_username,
            (SELECT COUNT(*) FROM ${IMAGE_TAG_TABLE} it2 WHERE it2.image_id = image.image_id) AS tag_count
        FROM ${IMAGE_TABLE}
        JOIN ${IMAGE_TAG_TABLE} ON image.image_id = image_tag.image_id
        LEFT JOIN ${MEMBER_TABLE} ON CAST(image.added_by AS TEXT) = CAST(member.member_id AS TEXT)
        WHERE image_tag.tag_id = ?
        ORDER BY image.image_id DESC
    `;
    try {
        return { err: undefined, images: DB.prepare(query).all(tag_id) as ImageWithMeta[] };
    } catch (err: unknown) {
        const error = toError(err);
        console.error('getImagesByTagId error:', error);
        return { err: error, images: undefined };
    }
};

export const getRecentImages = (limit = 50): DalResult<'images', ImageWithMeta[]> => {
    const query = `
        SELECT
            image.image_id,
            image.hash_id,
            image.extension,
            CAST(image.added_by AS TEXT) AS added_by,
            member.username AS uploader_username,
            (SELECT COUNT(*) FROM ${IMAGE_TAG_TABLE} it2 WHERE it2.image_id = image.image_id) AS tag_count
        FROM ${IMAGE_TABLE}
        LEFT JOIN ${MEMBER_TABLE} ON CAST(image.added_by AS TEXT) = CAST(member.member_id AS TEXT)
        ORDER BY image.image_id DESC
        LIMIT ?
    `;
    try {
        return { err: undefined, images: DB.prepare(query).all(limit) as ImageWithMeta[] };
    } catch (err: unknown) {
        const error = toError(err);
        console.error('getRecentImages error:', error);
        return { err: error, images: undefined };
    }
};

export const getImageStats = (): DalResult<'stats', ImageLibraryStats> => {
    try {
        const imgRow = DB.prepare(`SELECT COUNT(*) AS cnt FROM ${IMAGE_TABLE}`).get() as { cnt: number };
        const tagCounts = DB.prepare(`
            SELECT
                COUNT(*) AS totalTags,
                COALESCE(SUM(CASE WHEN cnt > 0 THEN 1 ELSE 0 END), 0) AS activeTagCount,
                COALESCE(SUM(CASE WHEN cnt = 0 THEN 1 ELSE 0 END), 0) AS emptyTagCount
            FROM (
                SELECT tag.tag_id, COUNT(image_tag.image_id) AS cnt
                FROM ${TAG_TABLE}
                LEFT JOIN ${IMAGE_TAG_TABLE} ON tag.tag_id = image_tag.tag_id
                GROUP BY tag.tag_id
            )
        `).get() as { totalTags: number; activeTagCount: number; emptyTagCount: number };

        return {
            err: undefined,
            stats: {
                totalImages: imgRow.cnt,
                totalTags: tagCounts.totalTags,
                activeTagCount: tagCounts.activeTagCount,
                emptyTagCount: tagCounts.emptyTagCount,
            },
        };
    } catch (err: unknown) {
        const error = toError(err);
        console.error('getImageStats error:', error);
        return { err: error, stats: undefined };
    }
};

export const getTopImageContributors = (limit = 5): DalResult<'contributors', ImageContributor[]> => {
    const query = `
        SELECT
            CAST(image.added_by AS TEXT) AS member_id,
            member.username AS username,
            COUNT(*) AS image_count
        FROM ${IMAGE_TABLE}
        LEFT JOIN ${MEMBER_TABLE} ON CAST(image.added_by AS TEXT) = CAST(member.member_id AS TEXT)
        GROUP BY CAST(image.added_by AS TEXT)
        ORDER BY image_count DESC
        LIMIT ?
    `;
    try {
        return {
            err: undefined,
            contributors: DB.prepare(query).all(limit) as ImageContributor[],
        };
    } catch (err: unknown) {
        const error = toError(err);
        console.error('getTopImageContributors error:', error);
        return { err: error, contributors: undefined };
    }
};

export const insertIntoTag = (name: string): RunDalResult => {
    const query = `INSERT INTO ${TAG_TABLE} (name) VALUES (?)`;
    try {
        return { err: undefined, info: DB.prepare(query).run(name) };
    } catch (err: unknown) {
        const error = toError(err);
        console.log(`insertIntoTags: \nError: `);
        console.error(error);
        return { err: error, info: undefined };
    }
};

export const insertIntoImageTag = (
    image_ids: (number | string)[],
    tag_ids: (number | string)[]
): RunDalResult => {
    const terms: string[] = [];
    const params: (number | string)[] = [];
    image_ids.forEach((i_id) => {
        tag_ids.forEach((t_id) => {
            terms.push('(?, ?)');
            params.push(i_id, t_id);
        });
    });
    const query = `INSERT OR IGNORE INTO ${IMAGE_TAG_TABLE} (image_id, tag_id) VALUES ${terms.join(',')}`;

    try {
        return { err: undefined, info: DB.prepare(query).run(...params) };
    } catch (err: unknown) {
        const error = toError(err);
        console.log(`insertIntoImageTag: \nError: `);
        console.error(error);
        return { err: error, info: undefined };
    }
};

export const deleteFromImageTag = (
    image_id: number | string,
    tag_id: number | string
): RunDalResult => {
    const query = `DELETE FROM ${IMAGE_TAG_TABLE} WHERE image_id = ? AND tag_id = ?`;
    try {
        return { err: undefined, info: DB.prepare(query).run(image_id, tag_id) };
    } catch (err: unknown) {
        const error = toError(err);
        console.error(`deleteFromImageTag: \nError: `, error);
        return { err: error, info: undefined };
    }
};

export const searchImageTagByImageId = (
    image_id: number | string
): DalResult<'image_tags', ImageTag[]> => {
    const query = `SELECT ${IMAGE_TAG_FIELDS} FROM ${IMAGE_TAG_TABLE} WHERE image_id = ?`;
    try {
        return { err: undefined, image_tags: DB.prepare(query).all(image_id) as ImageTag[] };
    } catch (err: unknown) {
        const error = toError(err);
        console.log(`searchImageTagByImageId: \nError: `);
        console.error(error);
        return { err: error, image_tags: undefined };
    }
};

// --- Command Access ---

export const findAccessByUserIdAndCommand = (
    user_id: string,
    command: string
): DalResult<'access', AccessRecord> => {
    const query = `SELECT ${ACCESS_FIELDS} FROM ${ACCESS_TABLE} WHERE user_id = ? AND command = ?`;
    try {
        return {
            err: undefined,
            access: DB.prepare(query).get(user_id, command) as AccessRecord | undefined,
        };
    } catch (err: unknown) {
        const error = toError(err);
        console.log(`findAccessByUserAndCommand: \nError: `);
        console.error(error);
        return { err: error, access: undefined };
    }
};

export const updateAccessByUserIdAndCommand = (
    user_id: string,
    command: string,
    is_allowed: 0 | 1,
    admin: string
): RunDalResult => {
    const stamp = Date.now();
    const query = `INSERT OR REPLACE INTO ${ACCESS_TABLE} (user_id, command, is_allowed, set_by, added_at) VALUES (?, ?, ?, ?, ?)`;
    try {
        return {
            err: undefined,
            info: DB.prepare(query).run(user_id, command, is_allowed, admin, stamp),
        };
    } catch (err: unknown) {
        const error = toError(err);
        console.log(`updateAccessByUserIdAndCommand: \nError: `);
        console.error(error);
        return { err: error, info: undefined };
    }
};

export const revokeAccessByUserIdAndCommand = (
    user_id: string,
    command: string,
    admin: string
): RunDalResult => updateAccessByUserIdAndCommand(user_id, command, 0, admin);

export const grantAccessByUserIdAndCommand = (
    user_id: string,
    command: string,
    admin: string
): RunDalResult => updateAccessByUserIdAndCommand(user_id, command, 1, admin);

export const insertCommands = (commands: CommandRecord[]): void => {
    const insert = DB.prepare(
        `INSERT INTO ${COMMAND_TABLE} (command, default_access) VALUES (@command, @default_access) ON CONFLICT(command) DO UPDATE SET default_access=@default_access`
    );
    const insertMany = DB.transaction((cmds: CommandRecord[]) => {
        for (const cmd of cmds) insert.run(cmd);
    });
    insertMany(commands);
};

export const findCommandByName = (str_command: string): DalResult<'command', CommandRecord> => {
    const query = `SELECT ${COMMAND_FIELDS} FROM ${COMMAND_TABLE} WHERE command = ?`;
    try {
        return {
            err: undefined,
            command: DB.prepare(query).get(str_command) as CommandRecord | undefined,
        };
    } catch (err: unknown) {
        const error = toError(err);
        console.log(`findCommandByName: \nError: `);
        console.error(error);
        return { err: error, command: undefined };
    }
};

export const initUserAccess = (user_id: string): DalResult<'commands', Database.RunResult> => {
    const stamp = Date.now();
    const query = `INSERT OR IGNORE INTO ${ACCESS_TABLE} (user_id, command, is_allowed, set_by, added_at) SELECT ?, command, default_access, 'System', ? FROM ${COMMAND_TABLE}`;
    try {
        const commands = DB.prepare(query).run(user_id, stamp);
        return { err: undefined, commands };
    } catch (err: unknown) {
        const error = toError(err);
        console.log(`initUserAccess: \nError: `);
        console.error(error);
        return { err: error, commands: undefined };
    }
};

export const updateMembersList = (member_list: MemberRecord[]): void => {
    const stamp = Date.now();
    const insert = DB.prepare(
        `INSERT OR IGNORE INTO ${MEMBER_TABLE} (member_id, username, added_at) VALUES (@member_id, @username, ${stamp})`
    );
    const insertMany = DB.transaction((members: MemberRecord[]) => {
        for (const member of members) insert.run(member);
    });
    insertMany(member_list);
};