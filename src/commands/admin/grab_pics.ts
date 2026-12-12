import {
    ChatInputCommandInteraction,
    PermissionFlagsBits,
    SlashCommandBuilder,
} from 'discord.js';
import * as UTIL from '../../utils';

export const data = new SlashCommandBuilder()
    .setName('grab_pics')
    .setDescription('Grabs animated images and stores them in the DB.')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addStringOption((option) =>
        option
            .setName('tag')
            .setDescription('The tag name for the images')
            .setRequired(true)
    );

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
    if (!(await UTIL.requireGuildAdmin(interaction))) {
        return;
    }

    const tag = interaction.options.getString('tag', true);
    void tag;
}
