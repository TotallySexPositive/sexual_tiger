import {
    ChatInputCommandInteraction,
    MessageFlags,
    SlashCommandBuilder,
} from 'discord.js';

export const data = new SlashCommandBuilder()
    .setName('repeat')
    .setDescription('Toggles whether or not clips and songs will repeat.');

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
    if (!interaction.guildId) {
        await interaction.reply({
            content: 'This command can only be used inside a server.',
            flags: MessageFlags.Ephemeral,
        });
        return;
    }

    const server = global.servers.get(interaction.guildId);
    if (!server) {
        await interaction.reply({
            content: 'Server audio state is not initialized.',
            flags: MessageFlags.Ephemeral,
        });
        return;
    }

    server.repeat = !server.repeat;
    const msg = server.repeat
        ? 'Sounds will repeat'
        : 'Sounds will not repeat';

    await interaction.reply(msg);
}
