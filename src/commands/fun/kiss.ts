import {
    ChatInputCommandInteraction,
    SlashCommandBuilder,
} from 'discord.js';
import * as UTIL from '../../utils';

export const data = new SlashCommandBuilder()
    .setName('kiss')
    .setDescription('Post an image of anime kiss.');

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.deferReply();
    await UTIL.postRandomImageByTag(interaction, 'kiss');
}
