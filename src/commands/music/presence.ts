import {
    ChatInputCommandInteraction,
    MessageFlags,
    SlashCommandBuilder,
} from 'discord.js';

export const data = new SlashCommandBuilder()
    .setName('presence')
    .setDescription('Toggles whether or not the bot should stay in voice channel after playing.');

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

    server.maintain_presence = !server.maintain_presence;
    const msg = server.maintain_presence
        ? "Ok, I'll hang out for a bit."
        : "Dont worry, I'll fucking drop you like a shit covered potato.";

    await interaction.reply(msg);
}
