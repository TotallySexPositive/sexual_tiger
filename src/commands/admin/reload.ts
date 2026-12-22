import {
    ChatInputCommandInteraction,
    MessageFlags,
    PermissionFlagsBits,
    SlashCommandBuilder,
} from 'discord.js';
import { loadAllCommands, syncGuildCommands } from '../../command_registry';
import * as UTIL from '../../utils';

export const data = new SlashCommandBuilder()
    .setName('reload')
    .setDescription('Reloads all commands and syncs dynamic tag slash commands.')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator);

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
    if (!(await UTIL.requireGuildAdmin(interaction))) {
        return;
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    loadAllCommands();
    const sync = await syncGuildCommands(interaction.client, interaction.guildId ?? undefined);

    const parts = [
        `Reloaded commands and synced ${sync.activeCount} active tag command(s).`,
    ];
    if (sync.added.length > 0) {
        parts.push(`Added: ${sync.added.map((t) => `\`/${t}\``).join(', ')}`);
    }
    if (sync.removed.length > 0) {
        parts.push(`Removed: ${sync.removed.map((t) => `\`/${t}\``).join(', ')}`);
    }
    if (sync.error) {
        parts.push(`Warning: ${sync.error.message}`);
    }

    await interaction.editReply({ content: parts.join('\n') });
}
