import fs from 'node:fs';
import path from 'node:path';
import {
    ChatInputCommandInteraction,
    PermissionFlagsBits,
    SlashCommandBuilder,
    User,
} from 'discord.js';
import * as UTIL from '../../utils';

interface QueuedUploadTask {
    file_path: string;
    url: string | null;
    message: {
        channel: { send: (msg: string) => void };
        author: User;
    };
}

const runTask = (task: QueuedUploadTask): Promise<string> =>
    new Promise((resolve, reject) => {
        UTIL.processAudioFileTask(task, (err: Error | null | undefined, result?: string) => {
            if (err) reject(err);
            else resolve(result ?? 'Upload processed.');
        });
    });

export const data = new SlashCommandBuilder()
    .setName('process_queued_uploads')
    .setDescription('Process any songs that have been FTP uploaded onto the server.')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator);

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
    if (!(await UTIL.requireGuildAdmin(interaction))) {
        return;
    }

    await interaction.deferReply();

    const uploadedAudioFolder = global.audio_dirs.get('uploaded');
    if (!uploadedAudioFolder) {
        await interaction.editReply('Upload directory is not configured.');
        return;
    }

    const filesToProcess = fs
        .readdirSync(uploadedAudioFolder)
        .filter((file) => file !== '.placeholder');

    if (filesToProcess.length === 0) {
        await interaction.editReply('No queued uploads found.');
        return;
    }

    await interaction.editReply(`Processing ${filesToProcess.length} queued upload(s)...`);

    for (const file of filesToProcess) {
        const uploadedFilePath = path.resolve(uploadedAudioFolder, file);
        console.log(`Processing ${uploadedFilePath}...`);

        try {
            const result = await runTask({
                file_path: uploadedFilePath,
                url: null,
                message: {
                    channel: { send: (msg: string) => interaction.followUp(msg).catch(() => {}) },
                    author: interaction.user,
                },
            });
            await interaction.followUp(result).catch(() => {});
        } catch (err: unknown) {
            await interaction.followUp(String(err)).catch(() => {});
        }
    }

    await interaction.followUp('Done processing all files in queue.').catch(() => {});
}
