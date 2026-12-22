import { EmbedBuilder, MessageFlags, SlashCommandBuilder } from 'discord.js';
import type { ChatInputCommandInteraction } from 'discord.js';
import {
    getCommandsByCategory,
    getDynamicTagCommandSummaries,
} from '../../command_registry';
import type { CustomNodeJsGlobal } from '../../types/CustomNodeJsGlobal';

declare const global: CustomNodeJsGlobal;

function chunkStrings(items: string[], maxLen = 1000): string[] {
    const chunks: string[] = [];
    let current = '';

    for (const item of items) {
        const next = current ? `${current}, ${item}` : item;
        if (next.length > maxLen && current) {
            chunks.push(current);
            current = item;
        } else {
            current = next;
        }
    }

    if (current) {
        chunks.push(current);
    }

    return chunks;
}

export const data = new SlashCommandBuilder()
    .setName('help')
    .setDescription('Displays general usage info for commands.')
    .addStringOption((opt) =>
        opt
            .setName('category')
            .setDescription('Command category to get help for')
            .setRequired(false)
            .addChoices(
                { name: 'admin', value: 'admin' },
                { name: 'fun', value: 'fun' },
                { name: 'misc', value: 'misc' },
                { name: 'music', value: 'music' }
            )
    );

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
    const category = interaction.options.getString('category');

    if (!category) {
        const embed = new EmbedBuilder()
            .setTitle('Command Categories')
            .setColor(16312092)
            .setTimestamp();
        global.commandTypes.forEach((i: string) => {
            embed.addFields({ name: i, value: global.commandTypeDesc.get(i) || '' });
        });
        await interaction.reply({ embeds: [embed] });
        return;
    }

    if (!global.commandTypes.includes(category)) {
        await interaction.reply({
            content: 'Unknown command category.',
            flags: MessageFlags.Ephemeral,
        });
        return;
    }

    const embed = new EmbedBuilder()
        .setTitle(`${category} Commands`)
        .setColor(global.commandTypeColor.get(category) || 0xffffff)
        .setTimestamp();

    const staticCommands = getCommandsByCategory(category);
    const maxFields = category === 'fun' ? 21 : 25;
    let overflowCount = 0;

    for (const cmd of staticCommands) {
        if ((embed.data.fields?.length ?? 0) >= maxFields) {
            overflowCount += 1;
            continue;
        }
        embed.addFields({
            name: `/${cmd.data.name}`,
            value: cmd.data.description || 'No description.',
        });
    }

    if (category === 'fun') {
        const tagCommands = getDynamicTagCommandSummaries();
        if (tagCommands.length > 0) {
            const chunks = chunkStrings(tagCommands.map((t) => `\`/${t.name}\``));
            chunks.forEach((chunk, idx) => {
                if ((embed.data.fields?.length ?? 0) >= 24) {
                    overflowCount += 1;
                    return;
                }
                embed.addFields({
                    name:
                        idx === 0
                            ? `Image Tag Commands (${tagCommands.length})`
                            : `Image Tag Commands (cont.)`,
                    value: chunk,
                });
            });
        }

        embed.addFields({
            name: 'Add Images & Tags',
            value: 'Use `/images` or right-click any image → **Apps → Manage Image** to upload, tag, retag, untag, delete, or create new `/tag` commands.',
        });
    }

    await interaction.reply({ embeds: [embed] });
    if (overflowCount > 0) {
        await interaction.followUp(
            `There are ${overflowCount} more entries not shown due to Discord's embed field limit.`
        );
    }
}
