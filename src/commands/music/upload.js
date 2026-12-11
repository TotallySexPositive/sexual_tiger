import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { SlashCommandBuilder, MessageFlags } from 'discord.js';
import * as UTIL from '../../utils';

export const data = new SlashCommandBuilder()
    .setName('upload')
    .setDescription('Upload a song to the bot so it can be played back. Max file size is 8MB.')
    .addAttachmentOption(opt => opt
        .setName('file')
        .setDescription('Audio file to upload')
        .setRequired(true));

export async function execute(interaction) {
    const attachment = interaction.options.getAttachment('file');
    if (!attachment) {
        return interaction.reply({
            content: 'Need to actually attach something',
            flags: MessageFlags.Ephemeral,
        });
    }

    await interaction.deferReply();

    const fpath = path.resolve(global.audio_dirs.get('uploaded'), attachment.name);

    try {
        const res = await fetch(attachment.url);
        if (!res.ok || !res.body) {
            throw new Error(`HTTP ${res.status}`);
        }

        await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(fpath));

        UTIL.processAudioFile(
            fpath,
            null,
            {
                channel: { send: (msg) => interaction.followUp(msg).catch(() => {}) },
                author: interaction.user,
            },
            (err, success) => {
                if (err) {
                    interaction.followUp(err.message).catch(() => {});
                } else {
                    interaction.followUp(success).catch(() => {});
                }
            }
        );
    } catch (err) {
        console.error(err);
        await interaction.editReply('Failed to download attachment.').catch(() => {});
    }
}