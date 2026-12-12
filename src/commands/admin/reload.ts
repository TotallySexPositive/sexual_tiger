import path from 'node:path';
import {
    ChatInputCommandInteraction,
    MessageFlags,
    PermissionFlagsBits,
    SlashCommandBuilder,
} from 'discord.js';
import * as UTIL from '../../utils';

interface NodeDir {
    files(dir: string, cb: (err: Error | null, files: string[]) => void): void;
}

const dir = require('node-dir') as NodeDir;

export const data = new SlashCommandBuilder()
    .setName('reload')
    .setDescription('Refreshes a command so you can test changes.')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator);

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
    if (!(await UTIL.requireGuildAdmin(interaction))) {
        return;
    }

    dir.files(path.resolve('commands'), (err, files) => {
        if (err) {
            console.error(err);
            return;
        }
        files.forEach((filename) => {
            if (!filename.endsWith('.js')) return;
            delete require.cache[filename];
        });
    });

    await interaction.reply({ content: 'Reloaded all commands.', flags: MessageFlags.Ephemeral });
}
