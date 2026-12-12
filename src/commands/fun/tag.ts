import {
    ChatInputCommandInteraction,
    MessageFlags,
    SlashCommandBuilder,
} from 'discord.js';
import * as DAL from '../../dal';
import {execute as create} from './tag/create'

export const data = new SlashCommandBuilder()
    .setName('tag')
    .setDescription('Manage image tags.')
    .addSubcommand((sub) =>
        sub
            .setName('create')
            .setDescription('Create a new tag. Tag names must be 1 word.')
            .addStringOption((opt) =>
                opt
                    .setName('name')
                    .setDescription('Tag name (single word)')
                    .setRequired(true)
            )
    );

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
    const subcommand = interaction.options.getSubcommand();

    if (subcommand === 'create') {
        return create(interaction);
    }
}