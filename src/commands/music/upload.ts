import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';
import {
    ChatInputCommandInteraction,
    SlashCommandBuilder,
} from 'discord.js';
import * as UTIL from '../../utils';

export const data = new SlashCommandBuilder()
    .setName('upload')
    .setDescription('Upload a song to the bot so it can be played back. Max file size is 8MB.')
    .addAttachmentOption((opt) =>
        opt
            .setName('file')
            .setDescription('Audio file to upload')
            .setRequired(true)
    );

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
    const attachment = interaction.options.getAttachment('file', true);

    await interaction.deferReply();

    const uploadDir = global.audio_dirs.get('uploaded');
    if (!uploadDir) {
        await interaction.editReply('Upload directory is not configured.');
        return;
    }

    const fpath = path.resolve(uploadDir, path.basename(attachment.name));

    try {
        const res = await fetch(attachment.url);
        if (!res.ok || !res.body) {
            throw new Error(`HTTP ${res.status}`);
        }

        await pipeline(
            Readable.fromWeb(res.body as NodeWebReadableStream),
            fs.createWriteStream(fpath)
        );

        UTIL.processAudioFile(
            fpath,
            null,
            {
                channel: { send: (msg: string) => interaction.followUp(msg).catch(() => {}) },
                author: interaction.user,
            },
            (err: Error | null | undefined, success?: string) => {
                if (err) {
                    interaction.editReply(err.message).catch(() => {});
                } else {
                    interaction.editReply(success ?? 'Upload complete!').catch(() => {});
                }
            }
        );
    } catch (err: unknown) {
        console.error(err);
        await interaction.editReply('Failed to download attachment.').catch(() => {});
    }
}