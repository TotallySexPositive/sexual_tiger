import { MessageFlags } from 'discord.js';
import type { ChatInputCommandInteraction } from 'discord.js';
import * as UTIL from '../../../utils';

export async function execute(interaction: ChatInputCommandInteraction) {
    if (!(await UTIL.requireGuildAdmin(interaction))) {
        return;
    }

    const rawHash = interaction.options.getString('hash', true).trim();
    const hash = rawHash.replace(/\.[^/.]+$/, '');

    if (!hash) {
        return interaction.reply({
            content: 'You must provide a valid file hash.',
            flags: MessageFlags.Ephemeral,
        });
    }

    const { err, image } = UTIL.deleteImageByHash(hash) as {
        err?: Error;
        image?: { hash_id: string; extension: string };
    };

    if (err) {
        return interaction.reply({ content: err.message, flags: MessageFlags.Ephemeral });
    }
    if (image === undefined) {
        return interaction.reply({
            content: 'There was no image with that hash.',
            flags: MessageFlags.Ephemeral,
        });
    }

    return interaction.reply(`Image: ${image.hash_id}${image.extension} has been deleted.`);
}
