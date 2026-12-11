import fs from 'node:fs';
import path from 'node:path';
import { SlashCommandBuilder } from 'discord.js';
import * as UTIL from '../../utils';

const runTask = (task) =>
    new Promise((resolve, reject) => {
        UTIL.processAudioFileTask(task, (err, result) => {
            if (err) reject(err);
            else resolve(result);
        });
    });

export const data = new SlashCommandBuilder()
    .setName('process_queued_uploads')
    .setDescription('Process any songs that have been FTP uploaded onto the server.');

export async function execute(interaction) {
    const uploadedAudioFolder = global.audio_dirs.get('uploaded');
    const filesToProcess = fs
        .readdirSync(uploadedAudioFolder)
        .filter(file => file !== '.placeholder');

    await interaction.deferReply();

    if (filesToProcess.length === 0) {
        return interaction.editReply('No queued uploads found.');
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
                    channel: { send: (msg) => interaction.followUp(msg).catch(() => {}) },
                    author: interaction.user,
                },
            });
            await interaction.followUp(result).catch(() => {});
        } catch (err) {
            await interaction.followUp(String(err)).catch(() => {});
        }
    }

    await interaction.followUp('Done processing all files in queue.').catch(() => {});
}