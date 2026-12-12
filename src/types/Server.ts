import { Song } from './Song';
import { SongRow } from '../dal';
import { AudioPlayer, VoiceConnection } from '@discordjs/voice';

export class Server {
    constructor() {
        this.repeat = false;
        this.current_song = null;
        this.maintain_presence = true;
        this.default_volume = .125;
        this.volume = .125;
        this.pre_mute_volume = null;
        this.max_volume = 1;
        this.clip_volume = .75;
        this.super_admins = ["231574835694796801", "183388696207294465", "231606224909500418"];
        this.song_queue = [];
        this.shuffle = false;
    }
    repeat: boolean;
    current_song: Song | SongRow | null;
    maintain_presence: boolean;
    audioPlayer?: AudioPlayer;
    voiceConnection?: VoiceConnection;
    default_volume: number;
    volume: number;
    pre_mute_volume: number | null;
    max_volume: number;
    clip_volume: number;
    super_admins: Array<string>;
    song_queue: Array<Song | SongRow>;
    shuffle: boolean;
}