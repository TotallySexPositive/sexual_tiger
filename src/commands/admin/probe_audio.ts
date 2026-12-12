import fs from 'node:fs';
import path from 'node:path';
import {
    ChatInputCommandInteraction,
    MessageFlags,
    PermissionFlagsBits,
    SlashCommandBuilder,
} from 'discord.js';
import * as DAL from '../../dal';
import * as UTIL from '../../utils';

interface FFProbeResult {
    streams: Array<{ duration: number | string }>;
}

type NodeFFProbe = ((filePath: string) => Promise<FFProbeResult>) & {
    SYNC?: boolean;
};

const probe = require('node-ffprobe') as NodeFFProbe;

export const data = new SlashCommandBuilder()
    .setName('probe_audio')
    .setDescription('Probes all hashed audio files and updates their length in the database.')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator);

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
    if (!(await UTIL.requireGuildAdmin(interaction))) {
        return;
    }

    const hashedAudioPath = global.audio_dirs.get('hashed');
    if (!hashedAudioPath) {
        await interaction.reply({
            content: 'Hashed audio directory is not configured.',
            flags: MessageFlags.Ephemeral,
        });
        return;
    }

    const filesToProcess = fs.readdirSync(hashedAudioPath);
    console.log('Probing audio!');

    probe.SYNC = true;
    filesToProcess.forEach((file) => {
        probe(path.resolve(hashedAudioPath, file)).then((probeData) => {
            const { err: s_err, song } = DAL.findSongByIdentifier(file.substring(0, 32));
            if (s_err || !song) {
                console.log('Failed to find song in DB that existed in hash folder.  Uh oh...');
                console.log(file.substring(0, 32));
            } else {
                song.duration = Math.ceil(Number(probeData.streams[0].duration));
                DAL.updateSong(song);
            }
            console.log('in that probe yo');
        });
    });
    console.log('Probing audio Finished!');
}
