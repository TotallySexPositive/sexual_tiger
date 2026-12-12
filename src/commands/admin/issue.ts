import path from 'node:path';
import {
    ChatInputCommandInteraction,
    PermissionFlagsBits,
    SlashCommandBuilder,
} from 'discord.js';
import { Octokit } from '@octokit/rest';
import * as UTIL from '../../utils';

interface AuthConfig {
    github_token?: string;
    github_steve?: string;
}

const auth = require(path.resolve('auth.json')) as AuthConfig;

export const data = new SlashCommandBuilder()
    .setName('issue')
    .setDescription('Creates a new issue on the Github tracker.')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addStringOption((option) =>
        option
            .setName('description')
            .setDescription('Issue title/description')
            .setRequired(true)
    );

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
    if (!(await UTIL.requireGuildAdmin(interaction))) {
        return;
    }

    const valid_users: Record<string, string | undefined> = {
        '231574835694796801': auth.github_token,
        '231606224909500418': auth.github_token,
        '183388696207294465': auth.github_steve,
    };

    const token = valid_users[interaction.user.id];
    if (!token) {
        await interaction.reply({ content: 'I dont know who you are.  You are the issue!' });
        return;
    }

    const description = interaction.options.getString('description', true);
    const octokit = new Octokit({ auth: token });

    try {
        const result = await octokit.issues.create({
            owner: 'narayanjr',
            repo: 'sexual_tiger',
            title: description,
        });
        await interaction.reply({
            content: `Issue #${result.data.number} Title: ${result.data.title}  has been created`,
        });
    } catch (error: unknown) {
        console.log(error);
        await interaction.reply({ content: 'Errored out while POSTing issue.' });
    }
}
