import path from 'node:path';
import fs from 'node:fs';
import { exec } from 'node:child_process';
import {
    APIInteractionGuildMember,
    ChatInputCommandInteraction,
    Client,
    Collection,
    GuildMember,
    MessageComponentInteraction,
    MessageFlags,
    PermissionFlagsBits,
    PermissionsBitField,
    RepliableInteraction,
    VoiceBasedChannel,
} from 'discord.js';
import {
    AudioPlayerStatus,
    VoiceConnectionStatus,
    createAudioPlayer,
    createAudioResource,
    entersState,
    joinVoiceChannel,
} from '@discordjs/voice';
import * as DAL from './dal';
import type { Server } from './types/Server';

interface FFProbeResult {
    streams: Array<{ duration: number | string }>;
}

const md5 = require('md5') as (message: string | Buffer) => string;
const probe = require('node-ffprobe') as (filePath: string) => Promise<FFProbeResult>;
const recursive = require('recursive-readdir') as (
    dir: string,
    cb: (err: Error | null, files: string[]) => void
) => void;

export interface AudioMessageLike {
    channel: { send: (msg: string) => unknown };
    author: { id: string; username: string };
}

export interface AudioFileTask {
    file_path: string;
    url: string | null;
    message: AudioMessageLike;
}

export interface ProcessedSongInfo {
    song_id: number;
    name: string;
}

export type ProcessAudioCallback = (
    err: Error | null | undefined,
    success?: string,
    songInfo?: ProcessedSongInfo
) => void;

export type VerifyTagsResult =
    | { err: Error; tags: undefined }
    | { err: Error; tags: string[] }
    | { err: undefined; tags: DAL.Tag[] };

export const DEFAULT_ACTIVITY_NAME = 'pick up sticks.';

type GuildAudioStateListener = (guildId: string) => void;

function getGuildAudioStateListeners(): Set<GuildAudioStateListener> {
    const globalObj = globalThis as { __guildAudioStateListeners?: Set<GuildAudioStateListener> };
    if (!globalObj.__guildAudioStateListeners) {
        globalObj.__guildAudioStateListeners = new Set<GuildAudioStateListener>();
    }
    return globalObj.__guildAudioStateListeners;
}

export function onGuildAudioStateChange(listener: GuildAudioStateListener): () => void {
    const listeners = getGuildAudioStateListeners();
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

export function notifyGuildAudioStateChange(guildId: string): void {
    const listeners = getGuildAudioStateListeners();
    for (const listener of listeners) {
        try {
            listener(guildId);
        } catch (err) {
            console.error('Guild audio state listener error:', err);
        }
    }
}

export function resetPresence(client?: Client | null): void {
    client?.user?.setPresence({ activities: [{ name: DEFAULT_ACTIVITY_NAME }] });
}

export function applyServerVolume(server?: Server | null): boolean {
    if (!server?.audioPlayer) return false;
    const state = server.audioPlayer.state;
    if (state.status !== AudioPlayerStatus.Idle && state.resource?.volume) {
        state.resource.volume.setVolume(server.volume);
        return true;
    }
    return false;
}

export function isInt(value: string | number): boolean {
    const er = /^-?[0-9]+$/;
    return er.test(String(value));
}

export function isAdmin(member?: GuildMember | APIInteractionGuildMember | null): boolean {
    if (!member || !member.permissions || typeof member.permissions === 'string') return false;
    return member.permissions.has(PermissionsBitField.Flags.Administrator);
}

export async function requireGuildAdmin(
    interaction: ChatInputCommandInteraction
): Promise<boolean> {
    if (!interaction.inGuild()) {
        await interaction.reply({
            content: 'This command can only be used inside a server.',
            flags: MessageFlags.Ephemeral,
        });
        return false;
    }

    if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
        await interaction.reply({
            content: 'You must be a server administrator to use this command.',
            flags: MessageFlags.Ephemeral,
        });
        return false;
    }

    return true;
}

export async function playAudio(
    interaction: RepliableInteraction | MessageComponentInteraction,
    voiceChannel: VoiceBasedChannel,
    server: Server,
    shouldDisplay = true
): Promise<void> {
    const connection = joinVoiceChannel({
        channelId: voiceChannel.id,
        guildId: voiceChannel.guild.id,
        adapterCreator: voiceChannel.guild.voiceAdapterCreator,
        selfDeaf: true,
    });

    try {
        await entersState(connection, VoiceConnectionStatus.Ready, 5000);

        if (server.audioPlayer) {
            server.audioPlayer.removeAllListeners();
            server.audioPlayer.stop(true);
        }

        const player = createAudioPlayer();
        connection.subscribe(player);

        server.audioPlayer = player;
        server.voiceConnection = connection;

        playNextSong(server, voiceChannel, shouldDisplay);
    } catch (error: unknown) {
        console.error('Voice join failed:', error);
        connection.destroy();
        if (
            (interaction.isMessageComponent() ||
                (interaction.isModalSubmit() && interaction.isFromMessage())) &&
            interaction.deferred
        ) {
            await interaction.followUp({
                content: 'Failed to join voice channel.',
                flags: MessageFlags.Ephemeral,
            });
        } else if (interaction.deferred || interaction.replied) {
            await interaction.editReply({ content: 'Failed to join voice channel.' });
        } else {
            await interaction.reply({
                content: 'Failed to join voice channel.',
                flags: MessageFlags.Ephemeral,
            });
        }
    }
}

function playNextSong(server: Server, voiceChannel: VoiceBasedChannel, shouldDisplay = true): void {
    const player = server.audioPlayer;
    if (!player) return;

    const song =
        server.repeat && server.current_song ? server.current_song : server.song_queue.shift();

    if (!song) {
        server.current_song = null;
        if (!server.maintain_presence) {
            if (
                server.voiceConnection &&
                server.voiceConnection.state?.status !== VoiceConnectionStatus.Destroyed
            ) {
                server.voiceConnection.destroy();
            }
            server.voiceConnection = undefined;
        }
        resetPresence(voiceChannel.guild.client);
        notifyGuildAudioStateChange(voiceChannel.guild.id);
        return;
    }

    server.current_song = song;

    if (shouldDisplay) {
        voiceChannel.guild.client.user?.setPresence({
            activities: [{ name: `🎵 ${song.name}` }],
        });
    } else {
        resetPresence(voiceChannel.guild.client);
    }

    const hashedDir = global.audio_dirs.get('hashed');
    if (!hashedDir) return;

    const resource = createAudioResource(path.resolve(hashedDir, `${song.hash_id}.mp3`), {
        inlineVolume: true,
    });
    const volume = song.is_clip ? server.clip_volume : server.volume;
    resource.volume?.setVolume(volume);

    player.play(resource);
    notifyGuildAudioStateChange(voiceChannel.guild.id);

    player.once(AudioPlayerStatus.Idle, () => {
        if (server.audioPlayer !== player) return;
        DAL.incrementNumPlays(song.song_id);
        playNextSong(server, voiceChannel, shouldDisplay);
    });
}

export function playUrl(
    url: string,
    _interaction: RepliableInteraction | MessageComponentInteraction | undefined,
    voiceChannel: VoiceBasedChannel
): void {
    const server = global.servers.get(voiceChannel.guild.id);
    if (!server) return;

    const connection = joinVoiceChannel({
        channelId: voiceChannel.id,
        guildId: voiceChannel.guild.id,
        adapterCreator: voiceChannel.guild.voiceAdapterCreator,
        selfDeaf: true,
    });

    entersState(connection, VoiceConnectionStatus.Ready, 5000)
        .then(() => {
            const player = createAudioPlayer();
            connection.subscribe(player);
            server.audioPlayer = player;
            server.voiceConnection = connection;

            const resource = createAudioResource(url, { inlineVolume: true });
            resource.volume?.setVolume(server.clip_volume);
            player.play(resource);

            player.on(AudioPlayerStatus.Idle, () => {
                if (!server.maintain_presence) {
                    server.current_song = null;
                    if (connection.state?.status !== VoiceConnectionStatus.Destroyed) {
                        connection.destroy();
                    }
                    if (server.voiceConnection === connection) {
                        server.voiceConnection = undefined;
                    }
                }
            });
        })
        .catch((reason: unknown) => {
            console.log(reason);
            connection.destroy();
        });
}

export function processAudioFileTask(t_obj: AudioFileTask, cb: ProcessAudioCallback): void {
    processAudioFile(t_obj.file_path, t_obj.url, t_obj.message, cb);
}

export function processAudioFile(
    file_path: string,
    url: string | null,
    message: AudioMessageLike,
    cb: ProcessAudioCallback
): void {
    const hashed_audio_path = global.audio_dirs.get('hashed');
    const stored_audio_path = global.audio_dirs.get('stored');
    if (!hashed_audio_path || !stored_audio_path) {
        cb(new Error('Audio directories are not configured.'), undefined);
        return;
    }

    console.log(`FP: ${file_path})`);

    const file_name = path.basename(file_path);

    console.log(`Started Processing file, ${file_name}`);
    message.channel.send(
        `Starting to process file: ${file_name}, I'll let you know when its ready.`
    );

    const file_hash = md5(fs.readFileSync(file_path));
    const cleaned_file_name = file_name
        .replace(/\.[^/.]+$/, '')
        .replace(/[_-]/g, ' ')
        .replace(/ +/g, ' ');
    const new_file_name = `${file_hash}.mp3`;

    const hashed_file_path = path.resolve(hashed_audio_path, new_file_name);
    const stored_file_path = path.resolve(stored_audio_path, `${cleaned_file_name}-${file_hash}`);

    const { err, song } = DAL.findSongByHashId(file_hash);

    if (err) {
        console.log('Oops?');
        console.log(err);
    } else if (song !== undefined) {
        fs.unlink(file_path, (err3) => {
            if (err3) {
                console.log('Failed to delete duplicate file.');
                console.log(err3);
            }
        });
        cb(new Error(`The given file already exists on the server by name, ${song.name}`), undefined);
        return;
    }

    const cmd = 'nice ';
    const args = [
        'ffmpeg-normalize',
        `"${file_path}"`,
        '-c:a',
        'libmp3lame',
        '-ofmt',
        'mp3',
        '-o',
        `"${hashed_file_path}"`,
        '-f',
        '-t',
        '-20',
    ];

    exec(cmd + args.join(' '), (execErr) => {
        if (execErr) {
            if (execErr.message.indexOf('Invalid data found') === -1) {
                console.log('Couldnt run command');
                console.log(execErr);
            }
            fs.unlink(file_path, (err3) => {
                if (err3) {
                    console.log(`Failed to Deleted offending file. ${file_path}`);
                    console.log(err3);
                } else {
                    console.log(`Deleted offending file. ${file_path}`);
                    message.channel.send(
                        'I dont know what the fuck you just tried to get me to process, but I deleted it. :stuck_out_tongue: '
                    );
                }
            });
            cb(new Error(`Failed to run ffmpeg-normalize. ${execErr.message}`), undefined);
        } else {
            const { err: i_err, info } = DAL.insertIntoSongs(
                file_hash,
                cleaned_file_name,
                stored_file_path,
                url,
                message.author.id
            );

            if (i_err || !info) {
                console.log(i_err);
                cb(
                    new Error(`Failed to run insert song into DB. ${i_err?.message ?? 'Unknown error'}`),
                    undefined
                );
            } else {
                probe_audio_file(file_hash);

                fs.rename(file_path, stored_file_path, (renameErr) => {
                    if (renameErr) {
                        console.log(`Failed to move file, ${file_path} to ${stored_file_path}`);
                        console.log(renameErr);
                    }
                });
                cb(
                    undefined,
                    `The song ID: ${info.lastInsertRowid}  Name: ${cleaned_file_name} has been added, You're the DJ ${message.author.username}!`,
                    { song_id: Number(info.lastInsertRowid), name: cleaned_file_name }
                );
            }
        }
    });
}

export function processImageFile(
    file_path: string,
    tag_names: string[],
    user_id: string | number
): Error | undefined {
    const hashed_image_path = global.image_dirs.get('hashed');
    if (!hashed_image_path) {
        return new Error('Hashed image directory is not configured.');
    }

    let ext = path.extname(file_path).replace(/\?.*$/, '');
    const tag_id = -1;

    if (ext === '' || ext === '.' || ext.length > 5) ext = '.gif';

    const file_hash = md5(fs.readFileSync(file_path));
    const new_file_name = file_hash + ext;
    const hashed_file_path = path.resolve(hashed_image_path, new_file_name);

    const vResult = verifyTags(tag_names);
    if (vResult.err && vResult.tags === undefined) {
        console.log(vResult.err);
        return vResult.err;
    } else if (vResult.err && vResult.tags !== undefined) {
        return new Error(`The following tags do not exist. ${vResult.tags.join(', ')}`);
    }
    const tags = vResult.tags;

    let image_id: number | undefined = undefined;
    const { err, image } = DAL.findImageByHashId(file_hash);

    if (err) {
        console.log(err);
    } else if (image !== undefined) {
        fs.unlink(file_path, (err3) => {
            if (err3) {
                console.log('Failed to delete duplicate file.');
                console.log(err3);
            }
        });
        image_id = image.image_id;
    }

    if (image_id === undefined) {
        const { err: err_i, info } = DAL.insertIntoImages(file_hash, ext, user_id);

        if (err_i || !info) {
            console.log(err_i);
            return new Error('Error while inserting image.');
        } else {
            fs.rename(file_path, hashed_file_path, (renameErr) => {
                if (renameErr) {
                    console.log(`Failed to move file, ${file_path} to ${hashed_file_path}`);
                    console.log(renameErr);
                }
            });
            image_id = Number(info.lastInsertRowid);
        }
    }

    if (image_id === undefined) {
        return new Error('Failed to add image to DB.');
    } else {
        const tag_ids = tags.map((tag) => tag.tag_id);
        const { err: it_err, info: it_info } = DAL.insertIntoImageTag([image_id], tag_ids);
        if (it_err) {
            return new Error(
                `Failed to create relationship between Image: ${it_info?.lastInsertRowid} and Tag: ${tag_id}`
            );
        }
    }
    return undefined;
}

export function verifyTags(tag_names: string[]): VerifyTagsResult {
    const { err, tags } = DAL.findTagsByNames(tag_names);
    if (err || !tags) {
        console.log(err);
        return { err: new Error('Crashed while verifying tags.'), tags: undefined };
    } else if (tag_names.length !== tags.length) {
        const found_tags = tags.map((tag) => tag.name);
        const invalid_tags = tag_names.filter((tag) => !found_tags.includes(tag));
        return { err: new Error('Invalid tags passed.'), tags: invalid_tags };
    } else {
        return { err: undefined, tags };
    }
}

function probe_audio_file(file_hash: string): void {
    const hashedDir = global.audio_dirs.get('hashed');
    if (!hashedDir) return;

    probe(path.resolve(hashedDir, `${file_hash}.mp3`))
        .then((data) => {
            const { err: s_err, song } = DAL.findSongByIdentifier(file_hash);
            if (s_err || !song) {
                console.log('Probe Audio File: Uh oh...');
                console.log(file_hash);
            } else {
                song.duration = Math.ceil(Number(data.streams[0].duration));
                if (song.duration <= global.clip_length) {
                    song.is_clip = 1;
                } else {
                    song.is_clip = 0;
                }

                DAL.updateSong(song);
            }
        })
        .catch((err: unknown) => {
            console.error(err);
        });
}

export function getFileSizeInMegaBytes(file: string): number {
    const stats = fs.statSync(file);
    const file_size_in_bytes = stats.size;
    const file_size_in_mb = file_size_in_bytes / 1000000.0;
    return file_size_in_mb;
}

const lastImageByTag = new Map<string, number>();

export async function postRandomImageByTag(
    interaction: ChatInputCommandInteraction,
    tag_name: string
): Promise<void> {
    const replyError = async (content: string): Promise<void> => {
        if (interaction.deferred || interaction.replied) {
            await interaction.editReply({ content });
        } else {
            await interaction.reply({ content, flags: MessageFlags.Ephemeral });
        }
    };

    const { err: t_err, tag } = DAL.findTagByName(tag_name);
    if (t_err) {
        await replyError('Crashed while finding tag.');
        return;
    }
    if (tag === undefined) {
        await replyError(`There is no tag with the name. ${tag_name}.`);
        return;
    }

    const tagKey = tag.name.toLowerCase();
    const lastImageId = lastImageByTag.get(tagKey);

    const { err, image } = DAL.getRandomImageByTag(tag.tag_id, lastImageId);
    if (err) {
        console.log(err);
        await replyError('Crashed finding image');
        return;
    }
    if (image === undefined) {
        await replyError(`Couldnt find any images for ${tag.name}.`);
        return;
    }

    const hashedImageDir = global.image_dirs.get('hashed');
    if (!hashedImageDir) {
        await replyError('Hashed image directory is not configured.');
        return;
    }

    lastImageByTag.set(tagKey, image.image_id);

    const file = path.resolve(hashedImageDir, image.hash_id + image.extension);
    let postId: string | undefined;

    if (interaction.deferred || interaction.replied) {
        const post = await interaction.editReply({ files: [file] });
        postId = post.id;
    } else {
        const res = await interaction.reply({ files: [file], withResponse: true });
        postId = res.resource?.message?.id;
    }

    if (!postId) return;

    const tagMap = global.img_resp_to_tag as unknown as Record<string, DAL.Tag>;
    tagMap[postId] = tag;
    global.img_resp_to_tag_order.push(postId);

    if (global.img_resp_to_tag_order.length > global.img_resp_to_tag_max_len) {
        const old_id = global.img_resp_to_tag_order.shift();
        if (old_id) {
            delete tagMap[old_id];
        }
    }
}

export function deleteImageByHash(hash: string): {
    err: Error | undefined;
    image: DAL.ImageRecord | undefined;
} {
    const { err, image } = DAL.findImageByHashId(hash);
    if (err) {
        console.log(err);
        return { err: new Error('Crashed while finding image.'), image: undefined };
    } else if (image === undefined) {
        return { err: undefined, image: undefined };
    } else {
        const { err: d_err, info } = DAL.deleteImageById(image.image_id);
        if (d_err) {
            console.log(d_err);
            return { err: new Error('Crashed while deleting image.'), image: undefined };
        } else if (!info || info.changes === 0) {
            return { err: undefined, image: undefined };
        } else {
            const hashedDir = global.image_dirs.get('hashed');
            const trashDir = global.image_dirs.get('trash');
            if (hashedDir && trashDir) {
                const file_path = path.resolve(hashedDir, image.hash_id + image.extension);
                const trash_path = path.resolve(trashDir, image.hash_id + image.extension);
                fs.rename(file_path, trash_path, (renameErr) => {
                    if (renameErr) {
                        console.log(`Failed to move deleted image, ${file_path} to ${trash_path}`);
                        console.log(renameErr);
                    }
                });
            }
            return { err: undefined, image };
        }
    }
}

export function isUserActionAllowed(
    user_id: string,
    command_name: string,
    server_id: string
): number | boolean {
    const server = global.servers.get(server_id);
    if (!server) return true;
    if (server.super_admins.includes(user_id)) {
        return 1;
    }

    const { access } = DAL.findAccessByUserIdAndCommand(user_id, command_name);

    if (access === undefined) {
        DAL.initUserAccess(user_id);
    }

    if (access) {
        return access.is_allowed;
    } else {
        const { command } = DAL.findCommandByName(command_name);
        if (command) {
            return command.default_access;
        }
        return true;
    }
}

export function updateCommandList(): void {
    const command_folders_path = path.resolve(__dirname, 'commands');
    const commands: DAL.CommandRecord[] = [];

    recursive(command_folders_path, (err, files) => {
        if (err) {
            console.error(err);
            return;
        }
        files.forEach((file) => {
            if (file.endsWith('.js') || file.endsWith('.ts')) {
                try {
                    delete require.cache[require.resolve(file)];
                    const temp = require(file) as { data?: { name: string } };
                    if (temp.data) {
                        const command: DAL.CommandRecord = {
                            command: temp.data.name,
                            default_access: 1,
                        };
                        commands.push(command);
                    }
                } catch {
                    // Skip files that fail to load
                }
            }
        });
        DAL.insertCommands(commands);
    });
}

export function updateMembersList(members: Collection<string, GuildMember>): void {
    const members_list: DAL.MemberRecord[] = [];
    members.forEach((val) => {
        members_list.push({ member_id: val.id, username: val.user.username });
    });

    DAL.updateMembersList(members_list);
}

export function splitTable(table: string, maxChars = 1950): string[] {
    const lines = table.split('\n');
    const chunks: string[] = [];
    let currentChunk = '';

    for (const line of lines) {
        if (currentChunk.length + line.length + 1 > maxChars && currentChunk.length > 0) {
            chunks.push(currentChunk);
            currentChunk = line;
        } else {
            if (currentChunk.length > 0) {
                currentChunk += '\n' + line;
            } else {
                currentChunk = line;
            }
        }
    }

    if (currentChunk.length > 0) {
        chunks.push(currentChunk);
    }

    return chunks;
}
