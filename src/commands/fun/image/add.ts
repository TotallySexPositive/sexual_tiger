import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { MessageFlags } from 'discord.js';
import type { ChatInputCommandInteraction } from 'discord.js';
import validator from 'validator';
import { readChunk } from 'read-chunk';
import imageType, { minimumBytes } from 'image-type';
import download from 'image-downloader';
import * as UTIL from '../../../utils';
import type { CustomNodeJsGlobal } from '../../../types/CustomNodeJsGlobal';

declare const global: CustomNodeJsGlobal;

export async function execute(interaction: ChatInputCommandInteraction) {
    const url = interaction.options.getString('url', true).trim();
    const tags = interaction.options
        .getString('tags', true)
        .split(',')
        .map(t => t.trim())
        .filter(Boolean);

    if (tags.length === 0) {
        return interaction.reply({
            content: 'You must provide at least one tag.',
            flags: MessageFlags.Ephemeral,
        });
    }

    if (!validator.isURL(url)) {
        return interaction.reply({
            content: 'Invalid url sent.',
            flags: MessageFlags.Ephemeral,
        });
    }

    const vResult = UTIL.verifyTags(tags) as { err?: Error; tags?: string[] };
    if (vResult.err && vResult.tags === undefined) {
        return interaction.reply({
            content: 'Crashed while verifying tags.',
            flags: MessageFlags.Ephemeral,
        });
    }
    if (vResult.err && vResult.tags !== undefined) {
        return interaction.reply({
            content: `The following tags do not exist. ${vResult.tags.join(', ')}`,
            flags: MessageFlags.Ephemeral,
        });
    }

    await interaction.deferReply();

    let downloadedPath: string | undefined;

    try {
        const tmpDir = global.image_dirs.get('tmp') ?? path.resolve('images', 'tmp');
        const dest = path.resolve(tmpDir, `${crypto.randomBytes(16).toString('hex')}.gif`);

        const { filename } = await download.image({ url, dest });
        downloadedPath = filename;

        const buffer = await readChunk(filename, { length: minimumBytes });
        const detected = await imageType(buffer);

        if (!detected || !detected.mime.includes('image')) {
            await fs.promises.unlink(filename).catch(() => {});
            return interaction.editReply("That doesn't look like an image to me.");
        }

        const size = UTIL.getFileSizeInMegaBytes(filename);
        if (size > 8) {
            console.log(`Skipped file ${filename} because it was too big.`);
            await fs.promises.unlink(filename).catch(err => {
                console.log('Failed to delete image that was too big');
                console.log(err);
            });
            return interaction.editReply('File is too large, max size is 8 MB.');
        }

        const correctedFilename = `${filename.replace(/\.[^/.]+$/, '')}.${detected.ext}`;
        await fs.promises.rename(filename, correctedFilename);
        downloadedPath = correctedFilename;

        const iErr = UTIL.processImageFile(correctedFilename, tags, interaction.user.id);
        if (iErr) {
            console.log(iErr);
            await fs.promises.unlink(correctedFilename).catch(() => {});
            return interaction.editReply(iErr.message);
        }

        return interaction.editReply('Image added and tagged.');
    } catch (err) {
        console.log(err);
        if (downloadedPath) {
            await fs.promises.unlink(downloadedPath).catch(() => {});
        }
        return interaction.editReply(
            `Crashed while downloading image. ${err instanceof Error ? err.message : String(err)}`
        );
    }
}
