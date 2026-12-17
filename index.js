require('dotenv').config();

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const {
  Client,
  GatewayIntentBits,
  Partials,
  MessageFlags,
  PermissionsBitField,
  ChannelType,
  ButtonBuilder,
  ButtonStyle,
  ActionRowBuilder,
  StringSelectMenuBuilder,
  ContainerBuilder,
  TextDisplayBuilder,
  MediaGalleryBuilder,
  SlashCommandBuilder,
  REST,
  Routes,
  AttachmentBuilder,
} = require('discord.js');

const E = process.env;
const PREFIX = '!';
const V2 = MessageFlags.IsComponentsV2;

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildVoiceStates,
  ],
  partials: [Partials.Channel, Partials.Message],
});

const sessionMessages = new Map();
const sessionVotes = new Map();
const closingTickets = new Set();
const SESSION_REFRESH_MS = 30000;
const REQUIRED_SESSION_VOTES = 4;

const PLAYER_CAPACITY = Number(E.PLAYER_CAPACITY) || 30;
const QUEUE_CAPACITY = Number(E.QUEUE_CAPACITY) || 30;

const PRIORITIES = [
  'Bank Robbery',
  'Jewelry Robbery',
  'Hostage Scene',
];

const TICKET_TYPES = {
  management: {
    name: 'Management Ticket',
    category: E.MANAGEMENT_CATEGORY_ID,
    role: E.MANAGEMENT_ROLE_ID,
  },
  report: {
    name: 'Report Ticket',
    category: E.REPORT_CATEGORY_ID,
    role: E.REPORT_ROLE_ID,
  },
  general: {
    name: 'General Support',
    category: E.GENERAL_CATEGORY_ID,
    role: E.GENERAL_SUPPORT_ROLE_ID,
  },
};

// ==========================================
// DASHBOARD CONTENT (edit your rules here)
// ==========================================

const DASHBOARD_TEXT =
  '>>> By being a member of the community you agree to adhere to all ' +
  'regulations listed, as well as the common sense clause covering anything ' +
  'not listed. Staff reserve the right to moderate you at their discretion ' +
  'at all times.';

const INGAME_REGULATIONS = [
  '>>> **1. Realistic Roleplay**\nAct as your character realistically would. __Fail RP__ is not permitted.',
  '',
  '**2. No RDM or VDM**\nNever kill or run over players without a valid roleplay reason.',
  '',
  '**3. New Life Rule**\nAfter dying, do **not** return to the scene or seek revenge.',
  '',
  '**4. No Metagaming or Powergaming**\nDo not use out-of-character information or force outcomes on others.',
  '',
  '**5. No Combat Logging**\nDo not leave the game to avoid a roleplay situation.',
  '',
  '**6. Priorities**\nBank robberies, jewelry robberies and hostage scenes require **staff approval**.',
  '',
  '-# The common sense clause applies to anything not listed.',
].join('\n');

const DISCORD_REGULATIONS = [
  '>>> **1. Be Respectful**\nNo harassment, hate speech or discrimination.',
  '',
  '**2. No Spam**\nDo not flood channels or **mass ping** members and staff.',
  '',
  '**3. Keep It Appropriate**\nNo NSFW, graphic or offensive content.',
  '',
  '**4. No Advertising**\nDo not promote other servers, including in DMs.',
  '',
  '**5. Use the Correct Channels**\nKeep conversations where they belong.',
  '',
  "**6. Follow Discord's Rules**\nThe Discord Terms of Service and Community Guidelines apply.",
  '',
  '-# The common sense clause applies to anything not listed.',
].join('\n');

// ==========================================
// RAILWAY WEB SERVER
// ==========================================

const PORT = Number(E.PORT) || 3000;

const webServer = http.createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    });

    return res.end(JSON.stringify({
      status: 'online',
      bot: client.isReady() ? 'connected' : 'connecting',
      server: 'Michigan State Roleplay',
    }));
  }

  res.writeHead(200, {
    'Content-Type': 'text/plain; charset=utf-8',
  });

  res.end('Michigan State Roleplay Bot is running!');
});

webServer.listen(PORT, '0.0.0.0', () => {
  console.log(`HTTP server listening on port ${PORT}`);
});

// ==========================================
// GENERAL HELPERS
// ==========================================

function isValidUrl(value) {
  if (!value) return false;

  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

function banner(environmentVariable) {
  const value = E[environmentVariable];
  return isValidUrl(value) ? value : '';
}

function parseEmoji(value) {
  const text = String(value ?? '').trim();
  if (!text) return null;

  const custom = text.match(/^<(a?):(\w+):(\d+)>$/);
  if (custom) {
    return { animated: custom[1] === 'a', name: custom[2], id: custom[3] };
  }

  if (/^\d{17,20}$/.test(text)) return { id: text };

  // Standard unicode emoji
  return /\p{Extended_Pictographic}/u.test(text) ? { name: text } : null;
}

function v2Options(container, ephemeral = false) {
  return {
    components: [container],
    flags: V2 | (ephemeral ? MessageFlags.Ephemeral : 0),
  };
}

async function replyV2(interaction, container, ephemeral = true) {
  const options = v2Options(container, ephemeral);

  if (interaction.deferred) {
    return interaction.editReply({
      components: [container],
    });
  }

  if (interaction.replied) {
    return interaction.followUp(options);
  }

  return interaction.reply(options);
}

function createPanel(
  title,
  description,
  bannerUrl = '',
  extra = [],
  includeFooter = true,
  footerUrl = E.FOOTER_IMAGE
) {
  const container = new ContainerBuilder();

  if (isValidUrl(bannerUrl)) {
    container.addMediaGalleryComponents(
      new MediaGalleryBuilder().addItems({
        media: { url: bannerUrl },
      })
    );
  }

  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent(`# ${title}\n${description}`)
  );

  for (const component of extra) {
    if (component) {
      container.addActionRowComponents(component);
    }
  }

  if (includeFooter && isValidUrl(footerUrl)) {
    container.addMediaGalleryComponents(
      new MediaGalleryBuilder().addItems({
        media: { url: footerUrl },
      })
    );
  }

  return container;
}

function errorMessage(message) {
  return createPanel('Something went wrong', message);
}

function successMessage(message) {
  return createPanel('Successful', message);
}

function isStaff(member) {
  if (!member) return false;

  return (
    member.permissions?.has(PermissionsBitField.Flags.Administrator) ||
    member.permissions?.has(PermissionsBitField.Flags.ManageGuild)
  );
}

// Full staff, or anyone holding the optional MOD_ROLE_ID role
function isMod(member) {
  if (isStaff(member)) return true;
  return Boolean(E.MOD_ROLE_ID && member?.roles?.cache?.has(E.MOD_ROLE_ID));
}

function isTicketStaff(member, channel) {
  if (isStaff(member)) return true;
  if (!member) return false;

  const roleIds = Object.values(TICKET_TYPES)
    .map(type => type.role)
    .filter(Boolean);

  const ticketType = channel?.topic?.match(/Type: ([a-z]+)/)?.[1];
  const specificRole = TICKET_TYPES[ticketType]?.role;

  if (specificRole && member.roles.cache.has(specificRole)) {
    return true;
  }

  return roleIds.some(roleId => member.roles.cache.has(roleId));
}

function roleMention(roleId) {
  return roleId ? `<@&${roleId}>` : '';
}

function safeText(value, maxLength = 1800) {
  return String(value ?? '')
    .replace(/@everyone/g, '@\u200beveryone')
    .replace(/@here/g, '@\u200bhere')
    .slice(0, maxLength);
}

function getDiscordErrorCode(error) {
  return error?.code ?? error?.rawError?.code ?? error?.data?.code;
}

function ticketCreationError(error) {
  const code = getDiscordErrorCode(error);

  console.error('Ticket creation failed:', error);

  if (String(code) === '60003') {
    return (
      '**Discord requires two-factor authentication for this action.**\n\n' +
      'The bot cannot create the ticket until the Discord account that owns ' +
      'the bot application satisfies the server 2FA requirement. ' +
      'This is a Discord security restriction, not a dropdown setting.'
    );
  }

  if (String(code) === '50013') {
    return (
      '**The bot is missing permissions to create this ticket.**\n\n' +
      'Give the bot the Manage Channels permission and check its role and ' +
      'channel permissions.'
    );
  }

  if (String(code) === '50001') {
    return (
      '**The bot does not have access to a required resource.**\n\n' +
      'Check its server and category permissions.'
    );
  }

  return (
    `Ticket creation failed.\n\n` +
    `**Discord error code:** ${code ?? 'Unknown'}\n` +
    'Check the Railway deployment logs for the full error.'
  );
}

// ==========================================
// ER:LC API
// ==========================================

async function getERLCData() {
  if (!E.ERLC_API_KEY) {
    throw new Error('ERLC_API_KEY is missing from Railway variables.');
  }

  const response = await fetch(
    'https://api.erlc.gg/v2/server?Players=true&Queue=true',
    {
      headers: {
        'server-key': E.ERLC_API_KEY,
      },
      signal: AbortSignal.timeout(15000),
    }
  );

  if (!response.ok) {
    throw new Error(`ER:LC API returned HTTP ${response.status}`);
  }

  return response.json();
}

function getPlayers(data) {
  const players = data.Players || data.players || [];
  return Array.isArray(players) ? players : [];
}

function getQueue(data) {
  const queue = data.Queue || data.queue || [];
  return Array.isArray(queue) ? queue : [];
}

// ==========================================
// DASHBOARD PANEL
// ==========================================

function dashboardMenu() {
  const options = [
    {
      label: 'In-Game Regulations',
      value: 'ingame',
      description: 'Rules for roleplay in ER:LC.',
      emoji: parseEmoji(E.INGAME_EMOJI),
    },
    {
      label: 'Discord Regulations',
      value: 'discord',
      description: 'Rules for our Discord server.',
      emoji: parseEmoji(E.DISCORD_EMOJI),
    },
    {
      label: 'Important Links',
      value: 'links',
      description: 'Useful community links.',
      emoji: parseEmoji(E.LINKS_EMOJI),
    },
  ].map(({ emoji, ...option }) => (emoji ? { ...option, emoji } : option));

  return new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId('dashboard_select')
      .setPlaceholder('Select an option')
      .addOptions(options)
  );
}

function dashboardPanel(title, description, rows = []) {
  return createPanel(
    title,
    description,
    banner('DASHBOARD_BANNER'),
    rows,
    true,
    banner('DASHBOARD_FOOTER') || E.FOOTER_IMAGE
  );
}

function buildDashboardPanel() {
  return dashboardPanel(
    'Michigan State Roleplay | Dashboard',
    DASHBOARD_TEXT,
    [dashboardMenu()]
  );
}

async function sendDashboardPanel(channel) {
  return channel.send(v2Options(buildDashboardPanel()));
}

function importantLinkButtons() {
  const buttons = [];

  for (let i = 1; i <= 5; i++) {
    const name = E[`LINK_${i}_NAME`]?.trim();
    const url = E[`LINK_${i}_URL`]?.trim();

    if (!name || !isValidUrl(url)) continue;

    buttons.push(
      new ButtonBuilder()
        .setLabel(name.slice(0, 80))
        .setStyle(ButtonStyle.Link)
        .setURL(url)
    );
  }

  return buttons.length
    ? [new ActionRowBuilder().addComponents(buttons)]
    : [];
}

async function handleDashboardSelect(interaction) {
  const choice = interaction.values[0];
  let container;

  if (choice === 'ingame') {
    container = dashboardPanel('In-Game Regulations', INGAME_REGULATIONS);
  } else if (choice === 'discord') {
    container = dashboardPanel('Discord Regulations', DISCORD_REGULATIONS);
  } else {
    const rows = importantLinkButtons();

    container = dashboardPanel(
      'Important Links',
      rows.length
        ? '>>> Use the **buttons** below to access our important links.'
        : '>>> No links have been configured yet.',
      rows
    );
  }

  // Resets the dropdown so the same option can be picked again
  await interaction.update({ components: [buildDashboardPanel()] });

  await interaction.followUp(v2Options(container, true));
}

// ==========================================
// WELCOME MESSAGES
// ==========================================

// WELCOME_EMOJI can be <:name:id>, <a:name:id>, a bare ID or a normal emoji
function welcomeEmoji() {
  const value = E.WELCOME_EMOJI?.trim();
  if (!value) return '👋';
  return /^\d{17,20}$/.test(value) ? `<:welcome:${value}>` : value;
}

client.on('guildMemberAdd', async member => {
  if (!E.WELCOME_CHANNEL_ID) return;

  try {
    const channel = await member.guild.channels.fetch(E.WELCOME_CHANNEL_ID);
    if (!channel?.isTextBased()) return;

    // ">>>" must be at the very start, or Discord shows it as plain text
    await channel.send({
      content: `>>> ${welcomeEmoji()} Welcome to ${member} **Michigan State Roleplay**! Hope you enjoy and stay.`,
      allowedMentions: { users: [member.id] },
    });
  } catch (error) {
    console.error('Welcome message failed:', error);
  }
});

// ==========================================
// VERIFICATION PANEL
// ==========================================

async function sendVerificationPanel(channel) {
  if (!isValidUrl(E.MELONLY_VERIFY_URL)) {
    throw new Error('MELONLY_VERIFY_URL is missing or invalid.');
  }

  const verifyButton = new ButtonBuilder()
    .setLabel('Verify')
    .setStyle(ButtonStyle.Link)
    .setURL(E.MELONLY_VERIFY_URL);

  const row = new ActionRowBuilder().addComponents(verifyButton);

  const container = createPanel(
    'Verification',
    'Welcome to **Michigan State Roleplay**!\n\n' +
      'To ensure a seamless experience and allow our systems to properly ' +
      'integrate with your account, all members must complete our verification ' +
      'process before accessing our full resources and services.\n\n' +
      'Please click the button below to begin your verification.',
    banner('VERIFICATION_BANNER'),
    [row]
  );

  return channel.send(v2Options(container));
}

// ==========================================
// SESSION PANEL - ER:LC PLAYER INFORMATION
// ==========================================

function sessionButtonRow() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('session_refresh')
      .setLabel('Refresh')
      .setStyle(ButtonStyle.Secondary)
  );
}

async function buildSessionPanel() {
  let players = [];
  let queue = [];
  let available = false;

  try {
    const data = await getERLCData();
    players = getPlayers(data);
    queue = getQueue(data);
    available = true;
  } catch (error) {
    console.error('ER:LC session information failed:', error.message);
  }

  const description = [
    '## Server Status',
    '**Players In-Game**',
    '```',
    `${available ? players.length : 'Unavailable'}/${PLAYER_CAPACITY}`,
    '```',
    '',
    '**Server Queue**',
    '```',
    `${available ? queue.length : 'Unavailable'}/${QUEUE_CAPACITY}`,
    '```',
    '',
    `-# Last updated: <t:${Math.floor(Date.now() / 1000)}:R>`,
  ].join('\n');

  return createPanel(
    'Michigan State Roleplay | Sessions',
    description,
    banner('SESSION_BANNER'),
    [sessionButtonRow()]
  );
}

async function refreshSessionMessage(message) {
  const container = await buildSessionPanel();

  return message.edit({
    components: [container],
  });
}

async function sendSessionPanel(channel) {
  const container = await buildSessionPanel();
  const message = await channel.send(v2Options(container));

  sessionMessages.set(message.id, {
    channelId: channel.id,
    messageId: message.id,
  });

  return message;
}

async function refreshAllSessionPanels() {
  for (const [messageId, saved] of sessionMessages) {
    try {
      const channel = await client.channels.fetch(saved.channelId);

      if (!channel || !channel.isTextBased() || !channel.messages) {
        sessionMessages.delete(messageId);
        continue;
      }

      const message = await channel.messages.fetch(messageId);
      await refreshSessionMessage(message);
    } catch (error) {
      console.error(
        `Session panel ${messageId} refresh failed:`,
        error.message
      );

      sessionMessages.delete(messageId);
    }
  }
}

// ==========================================
// SESSION VOTING SYSTEM
// ==========================================

function sessionVoteRow(disabled = false) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('session_vote')
      .setLabel('Vote to Start')
      .setStyle(ButtonStyle.Success)
      .setDisabled(disabled)
  );
}

function buildSessionVotePanel(votes, status) {
  const approved = status === 'active';

  let description;

  if (approved) {
    description =
      '## Session Approved\n' +
      'The required votes have been reached. The session is now active.\n\n' +
      `**Votes:** ${votes}/${REQUIRED_SESSION_VOTES}\n` +
      '**Status:** Started';
  } else {
    description =
      '## Session Vote\n' +
      'A session has been proposed for Michigan State Roleplay.\n\n' +
      'Vote below if you would like to participate.\n\n' +
      `**Votes:** ${votes}/${REQUIRED_SESSION_VOTES}\n` +
      '**Status:** Awaiting votes\n\n' +
      `-# ${REQUIRED_SESSION_VOTES} unique votes are required to start the session.`;
  }

  return createPanel(
    'Michigan State Roleplay | Session',
    description,
    banner('SESSION_BANNER'),
    [sessionVoteRow(approved)],
    false
  );
}

async function sendSessionVote(channel) {
  const guildId = channel.guild.id;
  const current = sessionVotes.get(guildId);

  if (current && (current.status === 'pending' || current.status === 'active')) {
    return {
      error: 'There is already a pending or active session.',
    };
  }

  const session = {
    status: 'pending',
    votes: new Set(),
    channelId: channel.id,
    messageId: null,
  };

  const container = buildSessionVotePanel(0, 'pending');
  const message = await channel.send(v2Options(container));

  session.messageId = message.id;
  sessionVotes.set(guildId, session);

  return { session, message };
}

async function updateSessionVoteMessage(guildId) {
  const session = sessionVotes.get(guildId);
  if (!session) return;

  try {
    const channel = await client.channels.fetch(session.channelId);
    if (!channel || !channel.messages) return;

    const message = await channel.messages.fetch(session.messageId);

    const container = buildSessionVotePanel(
      session.votes.size,
      session.status
    );

    await message.edit({
      components: [container],
    });
  } catch (error) {
    console.error('Could not update session vote:', error);
  }
}

async function handleSessionVote(interaction) {
  const session = sessionVotes.get(interaction.guildId);

  if (!session || session.status !== 'pending') {
    return replyV2(
      interaction,
      errorMessage('There is no active session vote right now.')
    );
  }

  if (session.votes.has(interaction.user.id)) {
    return replyV2(
      interaction,
      errorMessage('You have already voted.')
    );
  }

  session.votes.add(interaction.user.id);

  if (session.votes.size >= REQUIRED_SESSION_VOTES) {
    session.status = 'active';
  }

  await interaction.deferUpdate();
  await updateSessionVoteMessage(interaction.guildId);

  if (session.status === 'active') {
    await interaction.channel.send(
      v2Options(
        createPanel(
          'Session Started',
          'The required four votes have been reached.\n\n' +
            'The Michigan State Roleplay session is now approved and started.',
          banner('SESSION_BANNER'),
          [],
          false
        )
      )
    );
  }
}

async function shutdownSession(interaction) {
  const session = sessionVotes.get(interaction.guildId);

  if (session) {
    session.status = 'shutdown';
    await updateSessionVoteMessage(interaction.guildId);
  }

  const container = createPanel(
    'Michigan State Roleplay | Session Shutdown',
    'The session has been shut down.\n\n' +
      `**Shutdown by:** ${interaction.user}\n` +
      `**Date:** <t:${Math.floor(Date.now() / 1000)}:F>`,
    banner('SESSION_BANNER'),
    [],
    false
  );

  await interaction.channel.send(v2Options(container));

  return replyV2(
    interaction,
    successMessage('The session shutdown announcement has been posted.')
  );
}

// ==========================================
// TICKET PANEL
// ==========================================

function ticketMenu() {
  const menu = new StringSelectMenuBuilder()
    .setCustomId('ticket_create')
    .setPlaceholder('Select a ticket category')
    .addOptions(
      {
        label: 'Management Ticket',
        value: 'management',
        description: 'Contact the management team.',
      },
      {
        label: 'Report Ticket',
        value: 'report',
        description: 'Report a member or incident.',
      },
      {
        label: 'General Support',
        value: 'general',
        description: 'Get general assistance.',
      }
    );

  return new ActionRowBuilder().addComponents(menu);
}

async function sendTicketPanel(channel) {
  const container = createPanel(
    'Michigan State Roleplay | Support',
    '## Need assistance?\n' +
      'Welcome to our support centre!\n\n' +
      'Select the appropriate ticket category below. ' +
      'Our team will assist you as soon as possible.\n\n' +
      '**Available departments:**\n' +
      '- Management Support\n' +
      '- Member Reports\n' +
      '- General Support',
    banner('TICKET_BANNER'),
    [ticketMenu()]
  );

  return channel.send(v2Options(container));
}

async function findExistingTicket(guild, userId) {
  await guild.channels.fetch();

  return guild.channels.cache.find(channel =>
    channel.type === ChannelType.GuildText &&
    channel.topic?.includes(`Ticket owner: ${userId}`) &&
    !channel.topic?.includes('Status: deleted')
  );
}

// All ticket buttons use the neutral grey style
function ticketButtons() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('ticket_claim')
      .setLabel('Claim')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('ticket_close')
      .setLabel('Close')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('ticket_transcript')
      .setLabel('Transcript')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('ticket_delete')
      .setLabel('Delete')
      .setStyle(ButtonStyle.Secondary)
  );
}

function ticketControlPanel(status = 'open', claimedBy = null) {
  const description = [
    `**Status:** ${status === 'closed' ? 'Closed' : 'Open'}`,
    claimedBy ? `**Claimed by:** <@${claimedBy}>` : '**Claimed by:** Unclaimed',
    '',
    'Use the buttons below to manage this ticket.',
  ].join('\n');

  return createPanel(
    'Ticket Management',
    description,
    banner('TICKET_BANNER'),
    [ticketButtons()]
  );
}

async function createTicket(interaction, type) {
  if (!interaction.deferred && !interaction.replied) {
    await interaction.deferReply({
      flags: MessageFlags.Ephemeral | V2,
    });
  }

  const config = TICKET_TYPES[type];

  if (!config || !config.category) {
    return replyV2(
      interaction,
      errorMessage('This ticket category has not been configured.')
    );
  }

  try {
    const botMember = await interaction.guild.members.fetchMe();

    if (!botMember.permissions.has(PermissionsBitField.Flags.ManageChannels)) {
      return replyV2(
        interaction,
        errorMessage(
          'The bot needs the **Manage Channels** permission to create tickets.'
        )
      );
    }

    const existing = await findExistingTicket(
      interaction.guild,
      interaction.user.id
    );

    if (existing) {
      return replyV2(
        interaction,
        errorMessage(`You already have an open ticket: ${existing}`)
      );
    }

    const category = await interaction.guild.channels
      .fetch(config.category)
      .catch(() => null);

    if (!category || category.type !== ChannelType.GuildCategory) {
      return replyV2(
        interaction,
        errorMessage(
          'The configured ticket category does not exist or is not a category.'
        )
      );
    }

    if (config.role) {
      const role = await interaction.guild.roles
        .fetch(config.role)
        .catch(() => null);

      if (!role) {
        return replyV2(
          interaction,
          errorMessage('The staff role configured for this ticket does not exist.')
        );
      }
    }

    const safeName =
      interaction.user.username
        .toLowerCase()
        .replace(/[^a-z0-9-]/g, '-')
        .replace(/-+/g, '-')
        .slice(0, 20) || 'member';

    const permissionOverwrites = [
      {
        id: interaction.guild.id,
        deny: [PermissionsBitField.Flags.ViewChannel],
      },
      {
        id: interaction.user.id,
        allow: [
          PermissionsBitField.Flags.ViewChannel,
          PermissionsBitField.Flags.SendMessages,
          PermissionsBitField.Flags.ReadMessageHistory,
          PermissionsBitField.Flags.AttachFiles,
        ],
      },
      {
        id: botMember.id,
        allow: [
          PermissionsBitField.Flags.ViewChannel,
          PermissionsBitField.Flags.SendMessages,
          PermissionsBitField.Flags.ReadMessageHistory,
          PermissionsBitField.Flags.ManageChannels,
          PermissionsBitField.Flags.ManageMessages,
          PermissionsBitField.Flags.AttachFiles,
        ],
      },
    ];

    if (config.role) {
      permissionOverwrites.push({
        id: config.role,
        allow: [
          PermissionsBitField.Flags.ViewChannel,
          PermissionsBitField.Flags.SendMessages,
          PermissionsBitField.Flags.ReadMessageHistory,
        ],
      });
    }

    const channel = await interaction.guild.channels.create({
      name: `ticket-${safeName}`,
      type: ChannelType.GuildText,
      parent: category.id,
      permissionOverwrites,
      topic: `Ticket owner: ${interaction.user.id} | Type: ${type} | Status: open`,
      reason: `Ticket created by ${interaction.user.tag}`,
    });

    const mentionText = config.role
      ? `${roleMention(config.role)}\n\n`
      : '';

    const container = createPanel(
      config.name,
      `${mentionText}Welcome ${interaction.user}!\n\n` +
        'Your ticket has been created successfully.\n' +
        'Please explain your request and a member of our team will assist you.\n\n' +
        `**Opened by:** ${interaction.user.tag}`,
      banner('TICKET_BANNER'),
      [ticketButtons()]
    );

    await channel.send({
      ...v2Options(container),
      allowedMentions: {
        parse: [],
        roles: config.role ? [config.role] : [],
        users: [interaction.user.id],
      },
    });

    return replyV2(
      interaction,
      successMessage(`Your ticket has been created: ${channel}`)
    );
  } catch (error) {
    return replyV2(
      interaction,
      errorMessage(ticketCreationError(error))
    );
  }
}

async function handleTicketClaim(interaction) {
  const channel = interaction.channel;

  if (!isTicketStaff(interaction.member, channel)) {
    return replyV2(
      interaction,
      errorMessage('Only ticket staff can claim tickets.')
    );
  }

  const claimedMatch = channel.topic?.match(/Claimed by: (\d+)/);

  if (claimedMatch) {
    return replyV2(
      interaction,
      errorMessage(`This ticket has already been claimed by <@${claimedMatch[1]}>.`)
    );
  }

  const newTopic = `${channel.topic || ''} | Claimed by: ${interaction.user.id}`;

  await channel.setTopic(newTopic);

  await interaction.reply({
    content: `This ticket has been claimed by ${interaction.user}.`,
    allowedMentions: { parse: [] },
  });

  await interaction.message.edit({
    components: [
      ticketControlPanel('open', interaction.user.id),
    ],
  });
}

// ------------------------------------------
// Transcripts
// ------------------------------------------

async function createTicketTranscript(channel) {
  // Fetch up to 1000 messages (100 per request)
  const collected = [];
  let before;

  while (collected.length < 1000) {
    const batch = await channel.messages.fetch({
      limit: 100,
      ...(before ? { before } : {}),
    });

    if (batch.size === 0) break;

    collected.push(...batch.values());
    before = batch.last().id;

    if (batch.size < 100) break;
  }

  const ordered = collected.sort(
    (a, b) => a.createdTimestamp - b.createdTimestamp
  );

  const lines = [
    'Michigan State Roleplay - Ticket Transcript',
    `Channel: #${channel.name}`,
    `Channel ID: ${channel.id}`,
    `Created: ${new Date(channel.createdTimestamp).toISOString()}`,
    '',
    '----------------------------------------',
    '',
  ];

  for (const message of ordered) {
    const timestamp = new Date(message.createdTimestamp).toISOString();
    const author = message.author?.tag || 'Unknown user';
    const content = message.content || '[No text content]';

    lines.push(`[${timestamp}] ${author}:`);
    lines.push(content);

    if (message.attachments.size > 0) {
      for (const attachment of message.attachments.values()) {
        lines.push(`Attachment: ${attachment.url}`);
      }
    }

    lines.push('');
  }

  return Buffer.from(lines.join('\n'), 'utf8');
}

// Sends the transcript to the ticket owner's DMs and the transcript channel
async function deliverTranscript(channel, closedBy) {
  const ownerId = channel.topic?.match(/Ticket owner: (\d+)/)?.[1];
  const claimedBy = channel.topic?.match(/Claimed by: (\d+)/)?.[1];
  const type = channel.topic?.match(/Type: ([a-z]+)/)?.[1];
  const typeName = TICKET_TYPES[type]?.name || 'Ticket';

  const buffer = await createTicketTranscript(channel);
  const fileName = `${channel.name}-${channel.id}-transcript.txt`;
  const makeFile = () => new AttachmentBuilder(buffer, { name: fileName });

  // DM to the ticket owner
  let dmDelivered = false;

  if (ownerId) {
    const owner = await client.users.fetch(ownerId).catch(() => null);

    if (owner) {
      const dm = await owner
        .send({
          content:
            `Your **${typeName}** (#${channel.name}) in **Michigan State Roleplay** ` +
            `has been closed by **${closedBy.tag}**.\n` +
            'The transcript is attached below.',
          files: [makeFile()],
        })
        .catch(() => null);

      dmDelivered = Boolean(dm);
    }
  }

  // Transcript log channel
  let logDelivered = false;

  if (E.TRANSCRIPT_CHANNEL_ID) {
    const logChannel = await channel.guild.channels
      .fetch(E.TRANSCRIPT_CHANNEL_ID)
      .catch(() => null);

    if (logChannel && logChannel.isTextBased() && logChannel.send) {
      const log = await logChannel
        .send({
          content: [
            '**Ticket Closed**',
            `**Ticket:** #${channel.name}`,
            `**Type:** ${typeName}`,
            `**Owner:** ${ownerId ? `<@${ownerId}>` : 'Unknown'}`,
            `**Claimed by:** ${claimedBy ? `<@${claimedBy}>` : 'Unclaimed'}`,
            `**Closed by:** ${closedBy}`,
            `**Owner DM:** ${dmDelivered ? 'Delivered' : 'Could not deliver'}`,
          ].join('\n'),
          files: [makeFile()],
          allowedMentions: { parse: [] },
        })
        .catch(error => {
          console.error('Transcript channel send failed:', error);
          return null;
        });

      logDelivered = Boolean(log);
    } else {
      console.error('TRANSCRIPT_CHANNEL_ID is invalid or not a text channel.');
    }
  } else {
    console.error('TRANSCRIPT_CHANNEL_ID is missing from the variables.');
  }

  return { dmDelivered, logDelivered };
}

// ------------------------------------------
// Close = transcript to DMs + channel, then auto delete
// ------------------------------------------

async function handleTicketClose(interaction) {
  const channel = interaction.channel;
  const ownerId = channel.topic?.match(/Ticket owner: (\d+)/)?.[1];

  if (
    interaction.user.id !== ownerId &&
    !isTicketStaff(interaction.member, channel)
  ) {
    return replyV2(
      interaction,
      errorMessage('You cannot close this ticket.')
    );
  }

  if (closingTickets.has(channel.id)) {
    return replyV2(
      interaction,
      errorMessage('This ticket is already being closed.')
    );
  }

  closingTickets.add(channel.id);

  try {
    await interaction.reply({
      content: `This ticket has been closed by ${interaction.user}. Saving the transcript...`,
      allowedMentions: { parse: [] },
    });

    const { dmDelivered, logDelivered } = await deliverTranscript(
      channel,
      interaction.user
    );

    // Never delete the ticket if the transcript could not be saved anywhere
    if (!dmDelivered && !logDelivered) {
      closingTickets.delete(channel.id);

      await channel.send({
        content:
          'The transcript could not be delivered to the ticket owner or the ' +
          'transcript channel, so this ticket has **not** been deleted.\n' +
          'Check `TRANSCRIPT_CHANNEL_ID` and the bot permissions, then try again.',
        allowedMentions: { parse: [] },
      });

      return;
    }

    await channel.send({
      content:
        'The transcript has been sent' +
        `${dmDelivered ? ' to the ticket owner' : ''}` +
        `${dmDelivered && logDelivered ? ' and' : ''}` +
        `${logDelivered ? ' to the transcript channel' : ''}.\n` +
        'This ticket will be deleted in 5 seconds.',
      allowedMentions: { parse: [] },
    });

    setTimeout(() => {
      channel
        .delete(`Ticket closed by ${interaction.user.tag}`)
        .catch(error => {
          console.error('Ticket auto delete failed:', error);
          closingTickets.delete(channel.id);
        });
    }, 5000);
  } catch (error) {
    closingTickets.delete(channel.id);
    throw error;
  }
}

async function handleTicketTranscript(interaction) {
  if (!isTicketStaff(interaction.member, interaction.channel)) {
    return replyV2(
      interaction,
      errorMessage('Only ticket staff can create transcripts.')
    );
  }

  await interaction.deferReply({
    flags: MessageFlags.Ephemeral | V2,
  });

  const buffer = await createTicketTranscript(interaction.channel);

  const attachment = new AttachmentBuilder(buffer, {
    name: `ticket-${interaction.channel.id}-transcript.txt`,
  });

  await interaction.channel.send({
    content: `Ticket transcript requested by ${interaction.user}.`,
    files: [attachment],
    allowedMentions: { parse: [] },
  });

  return replyV2(
    interaction,
    successMessage('The ticket transcript has been created.')
  );
}

async function handleTicketDelete(interaction) {
  if (!isTicketStaff(interaction.member, interaction.channel)) {
    return replyV2(
      interaction,
      errorMessage('Only ticket staff can delete tickets.')
    );
  }

  await replyV2(
    interaction,
    successMessage('This ticket will be deleted in 5 seconds.')
  );

  const channel = interaction.channel;

  setTimeout(() => {
    channel.delete('Ticket deleted by staff').catch(console.error);
  }, 5000);
}

// ==========================================
// PRIORITY PANEL
// ==========================================

function priorityMenu() {
  const menu = new StringSelectMenuBuilder()
    .setCustomId('priority_request')
    .setPlaceholder('Select a priority request')
    .addOptions(
      PRIORITIES.map(priority => ({
        label: priority,
        value: priority,
        description: `Request priority for ${priority}`,
      }))
    );

  return new ActionRowBuilder().addComponents(menu);
}

async function sendPriorityPanel(channel) {
  const container = createPanel(
    'Michigan State Roleplay | Priority Requests',
    '## Request Priority\n' +
      'Use the dropdown below to request priority for an active scenario.\n\n' +
      '**Available priorities:**\n' +
      '- Bank Robbery\n' +
      '- Jewelry Robbery\n' +
      '- Hostage Scene\n\n' +
      '-# Requests are subject to staff approval.',
    banner('PRIORITY_BANNER'),
    [priorityMenu()]
  );

  return channel.send(v2Options(container));
}

async function submitPriorityRequest(interaction) {
  await interaction.deferReply({
    flags: MessageFlags.Ephemeral | V2,
  });

  const priority = interaction.values[0];

  if (!E.PRIORITY_REQUEST_CHANNEL_ID) {
    return replyV2(
      interaction,
      errorMessage('PRIORITY_REQUEST_CHANNEL_ID is missing from the variables.')
    );
  }

  const channel = await interaction.guild.channels
    .fetch(E.PRIORITY_REQUEST_CHANNEL_ID)
    .catch(() => null);

  if (!channel || !channel.isTextBased() || !channel.send) {
    return replyV2(
      interaction,
      errorMessage('The priority request channel is missing or invalid.')
    );
  }

  const buttons = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`priority_approve_${interaction.user.id}`)
      .setLabel('Approve')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(`priority_deny_${interaction.user.id}`)
      .setLabel('Deny')
      .setStyle(ButtonStyle.Danger)
  );

  const container = createPanel(
    'New Priority Request',
    `**Requested by:** ${interaction.user}\n` +
      `**Priority:** ${priority}\n` +
      '**Status:** Pending',
    banner('PRIORITY_BANNER'),
    [buttons]
  );

  await channel.send({
    ...v2Options(container),
    allowedMentions: { parse: [] },
  });

  return replyV2(
    interaction,
    successMessage('Your priority request has been submitted.')
  );
}

async function handlePriorityDecision(interaction) {
  if (!isStaff(interaction.member)) {
    return replyV2(
      interaction,
      errorMessage('You do not have permission to manage priority requests.')
    );
  }

  const approved = interaction.customId.startsWith('priority_approve_');
  const prefix = approved ? 'priority_approve_' : 'priority_deny_';
  const userId = interaction.customId.slice(prefix.length);

  await interaction.deferUpdate();

  const requestUser = await client.users.fetch(userId).catch(() => null);

  if (requestUser) {
    const dmContainer = createPanel(
      `Priority ${approved ? 'Approved' : 'Denied'}`,
      `Your priority request has been **${approved ? 'approved' : 'denied'}** by ${interaction.user}.`,
      banner('PRIORITY_BANNER')
    );

    await requestUser.send(v2Options(dmContainer)).catch(() => null);
  }

  const disabledRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('priority_completed')
      .setLabel(approved ? 'Approved' : 'Denied')
      .setStyle(approved ? ButtonStyle.Success : ButtonStyle.Danger)
      .setDisabled(true)
  );

  const updatedContainer = createPanel(
    'Priority Request',
    `**Status:** ${approved ? 'Approved' : 'Denied'}\n` +
      `**Handled by:** ${interaction.user}`,
    banner('PRIORITY_BANNER'),
    [disabledRow]
  );

  return interaction.editReply({
    components: [updatedContainer],
  });
}

// ==========================================
// WARNING STORAGE
// ==========================================

// Set DATA_DIR to a Railway volume path, or warnings reset on every deploy
const DATA_DIR = E.DATA_DIR || __dirname;
const WARNINGS_FILE = path.join(DATA_DIR, 'warnings.json');

function loadWarnings() {
  try {
    return JSON.parse(fs.readFileSync(WARNINGS_FILE, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw error; // never overwrite a file that could not be read
  }
}

function saveWarnings(data) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(WARNINGS_FILE, JSON.stringify(data, null, 2));
}

// ==========================================
// MODERATION COMMANDS
// ==========================================

function command(name, description) {
  return new SlashCommandBuilder().setName(name).setDescription(description);
}

const userOpt = (required = true) => o =>
  o.setName('user').setDescription('Member').setRequired(required);
const reasonOpt = (required = true) => o =>
  o.setName('reason').setDescription('Reason').setRequired(required).setMaxLength(400);
const textOpt = (name, description, max = 1500) => o =>
  o.setName(name).setDescription(description).setRequired(true).setMaxLength(max);

function moderationCommands() {
  return [
    command('kick', 'Kick a member.').addUserOption(userOpt()).addStringOption(reasonOpt()),
    command('ban', 'Ban a user.').addUserOption(userOpt()).addStringOption(reasonOpt()),
    command('softban', 'Ban then unban to remove a member and their recent messages.')
      .addUserOption(userOpt()).addStringOption(reasonOpt()),
    command('unban', 'Unban a user by ID.')
      .addStringOption(textOpt('user_id', 'User ID', 20)).addStringOption(reasonOpt()),
    command('timeout', 'Timeout a member.')
      .addUserOption(userOpt())
      .addIntegerOption(o =>
        o.setName('minutes').setDescription('Duration in minutes')
          .setRequired(true).setMinValue(1).setMaxValue(40320))
      .addStringOption(reasonOpt()),
    command('untimeout', 'Remove a timeout.').addUserOption(userOpt()).addStringOption(reasonOpt()),
    command('warn', 'Warn a member.').addUserOption(userOpt()).addStringOption(reasonOpt()),
    command('warnings', 'View a member\'s warnings.').addUserOption(userOpt()),
    command('delwarn', 'Delete one warning.')
      .addUserOption(userOpt()).addStringOption(textOpt('id', 'Warning ID', 12)),
    command('clearwarnings', 'Delete all of a member\'s warnings.').addUserOption(userOpt()),
    command('clear', 'Delete messages.')
      .addIntegerOption(o =>
        o.setName('amount').setDescription('Messages to check')
          .setRequired(true).setMinValue(1).setMaxValue(100))
      .addUserOption(userOpt(false)),
    command('slowmode', 'Set slowmode here (0 turns it off).')
      .addIntegerOption(o =>
        o.setName('seconds').setDescription('Seconds')
          .setRequired(true).setMinValue(0).setMaxValue(21600)),
    command('lock', 'Stop everyone sending messages here.'),
    command('unlock', 'Unlock this channel.'),
    command('hide', 'Hide this channel from everyone.'),
    command('unhide', 'Reset this channel\'s visibility.'),
    command('nick', 'Change or reset a nickname.')
      .addUserOption(userOpt())
      .addStringOption(o => o.setName('nickname').setDescription('Leave empty to reset').setMaxLength(32)),
    command('role', 'Add or remove a role.')
      .addSubcommand(s => s.setName('add').setDescription('Give a role.')
        .addUserOption(userOpt())
        .addRoleOption(o => o.setName('role').setDescription('Role').setRequired(true)))
      .addSubcommand(s => s.setName('remove').setDescription('Remove a role.')
        .addUserOption(userOpt())
        .addRoleOption(o => o.setName('role').setDescription('Role').setRequired(true))),
    command('vckick', 'Disconnect a member from voice.').addUserOption(userOpt()),
    command('vcmute', 'Server mute a member in voice.').addUserOption(userOpt()),
    command('vcunmute', 'Remove a voice server mute.').addUserOption(userOpt()),
  ];
}

function utilityCommands() {
  return [
    command('announce', 'Post an announcement panel.')
      .addStringOption(textOpt('title', 'Title', 200))
      .addStringOption(textOpt('message', 'Message'))
      .addChannelOption(o =>
        o.setName('channel').setDescription('Where to post')
          .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)),
    command('poll', 'Create a poll.')
      .addStringOption(textOpt('question', 'Question', 300))
      .addStringOption(textOpt('option1', 'First answer', 55))
      .addStringOption(textOpt('option2', 'Second answer', 55)),
    command('players', 'List players in the ER:LC server.'),
    command('queue', 'View the ER:LC queue.'),
    command('membercount', 'View the member count.'),
    command('roleinfo', 'View information about a role.')
      .addRoleOption(o => o.setName('role').setDescription('Role').setRequired(true)),
    command('help', 'List all commands.'),
  ];
}

// Commands handled below, and who can use them
const MOD_COMMANDS = [
  'kick', 'timeout', 'untimeout', 'warn', 'warnings', 'clear', 'slowmode',
  'nick', 'vckick', 'vcmute', 'vcunmute',
];
const ADMIN_COMMANDS = [
  'ban', 'softban', 'unban', 'delwarn', 'clearwarnings', 'lock', 'unlock',
  'hide', 'unhide', 'role', 'announce', 'poll',
];
const PUBLIC_COMMANDS = ['players', 'queue', 'membercount', 'roleinfo', 'help'];

// Staff cannot act on themselves, the owner, or anyone ranked at or above them
function outranks(actor, target) {
  const { guild } = actor;
  if (target.id === actor.id || target.id === guild.ownerId) return false;
  if (actor.id === guild.ownerId) return true;
  return actor.roles.highest.comparePositionTo(target.roles.highest) > 0;
}

async function logAction(interaction, text) {
  if (!E.MOD_LOG_CHANNEL_ID) return;

  try {
    const channel = await interaction.guild.channels.fetch(E.MOD_LOG_CHANNEL_ID);
    await channel.send({
      ...v2Options(createPanel(
        'Moderation Log',
        `${text}\n**Moderator:** ${interaction.user}\n` +
          `**Channel:** ${interaction.channel}\n` +
          `**Date:** <t:${Math.floor(Date.now() / 1000)}:F>`,
        '', [], false
      )),
      allowedMentions: { parse: [] },
    });
  } catch (error) {
    console.error('Mod log failed:', error.message);
  }
}

async function handleExtraCommand(interaction) {
  const name = interaction.commandName;
  const { guild, channel, options, member: actor } = interaction;

  if (ADMIN_COMMANDS.includes(name) && !isStaff(actor)) {
    return replyV2(interaction, errorMessage('You do not have permission to use this command.'));
  }
  if (MOD_COMMANDS.includes(name) && !isMod(actor)) {
    return replyV2(interaction, errorMessage('You do not have permission to use this command.'));
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral | V2 });

  const fail = text => replyV2(interaction, errorMessage(text));
  const done = text => replyV2(interaction, successMessage(text));
  const info = (title, text) => replyV2(interaction, createPanel(title, text));

  const user = options.getUser('user');
  const member = user ? await guild.members.fetch(user.id).catch(() => null) : null;
  const reason = options.getString('reason');
  const auditReason = `${interaction.user.tag}: ${reason || name}`.slice(0, 500);

  // Hierarchy check for every command that changes something about a member
  const targeted = [
    'kick', 'ban', 'softban', 'timeout', 'untimeout', 'warn', 'nick',
    'vckick', 'vcmute', 'vcunmute',
  ];
  if (targeted.includes(name) && member && !outranks(actor, member)) {
    return fail('You cannot use this on yourself or someone ranked at or above you.');
  }

  const finish = async (result, logText = result) => {
    await logAction(interaction, logText);
    return done(result);
  };

  switch (name) {
    case 'kick':
      if (!member?.kickable) return fail('I cannot kick this member.');
      await member.kick(auditReason);
      return finish(`**${user.tag}** was kicked.\n**Reason:** ${safeText(reason)}`);

    case 'ban':
      if (member && !member.bannable) return fail('I cannot ban this member.');
      await guild.members.ban(user.id, { reason: auditReason });
      return finish(`**${user.tag}** was banned.\n**Reason:** ${safeText(reason)}`);

    case 'softban':
      if (!member?.bannable) return fail('I cannot softban this member.');
      await guild.members.ban(user.id, { reason: auditReason, deleteMessageSeconds: 86400 });
      await guild.members.unban(user.id, auditReason);
      return finish(`**${user.tag}** was softbanned.\n**Reason:** ${safeText(reason)}`);

    case 'unban': {
      const id = options.getString('user_id').trim();
      const removed = await guild.members.unban(id, auditReason).then(() => true).catch(() => false);
      if (!removed) return fail('Could not unban. Check the ID and that the user is banned.');
      return finish(`<@${id}> was unbanned.\n**Reason:** ${safeText(reason)}`);
    }

    case 'timeout': {
      if (!member?.moderatable) return fail('I cannot timeout this member.');
      const minutes = options.getInteger('minutes');
      await member.timeout(minutes * 60000, auditReason);
      return finish(`**${user.tag}** was timed out for **${minutes} minutes**.\n**Reason:** ${safeText(reason)}`);
    }

    case 'untimeout':
      if (!member?.moderatable) return fail('I cannot change this member\'s timeout.');
      await member.timeout(null, auditReason);
      return finish(`Timeout removed from **${user.tag}**.\n**Reason:** ${safeText(reason)}`);

    case 'warn': {
      if (!member) return fail('That user is not in the server.');
      const data = loadWarnings();
      const key = `${guild.id}:${user.id}`;
      const id = Date.now().toString(36).toUpperCase();
      (data[key] ||= []).push({ id, reason, by: interaction.user.id, at: Date.now() });
      saveWarnings(data);

      const dm = await user.send(v2Options(createPanel(
        'Warning Issued',
        `**Server:** ${guild.name}\n**Reason:** ${safeText(reason)}\n**Issued by:** ${interaction.user}`,
        banner('STAFF_BANNER')
      ))).catch(() => null);

      const text = `${user} was warned (ID \`${id}\`, total ${data[key].length}).\n**Reason:** ${safeText(reason)}`;
      return finish(`${text}\n**Member DM:** ${dm ? 'Delivered' : 'Could not deliver'}`, text);
    }

    case 'warnings': {
      const list = loadWarnings()[`${guild.id}:${user.id}`] || [];
      const lines = list.slice(-10).map(w =>
        `\`${w.id}\` <t:${Math.floor(w.at / 1000)}:d> by <@${w.by}>\n${safeText(w.reason, 250)}`);
      return info('Warnings', `${user} has **${list.length}** warning(s).\n\n${lines.join('\n\n')}`);
    }

    case 'delwarn': {
      const data = loadWarnings();
      const key = `${guild.id}:${user.id}`;
      const id = options.getString('id').trim().toUpperCase();
      const list = data[key] || [];
      const remaining = list.filter(w => w.id !== id);
      if (remaining.length === list.length) return fail('No warning with that ID.');
      data[key] = remaining;
      saveWarnings(data);
      return finish(`Deleted warning \`${id}\` from ${user}.`);
    }

    case 'clearwarnings': {
      const data = loadWarnings();
      delete data[`${guild.id}:${user.id}`];
      saveWarnings(data);
      return finish(`Cleared all warnings for ${user}.`);
    }

    case 'clear': {
      const amount = options.getInteger('amount');
      let target = amount;
      if (user) {
        const recent = await channel.messages.fetch({ limit: amount });
        target = recent.filter(m => m.author.id === user.id);
      }
      const deleted = await channel.bulkDelete(target, true);
      return finish(`Deleted **${deleted.size} messages**${user ? ` from ${user}` : ''}.`);
    }

    case 'slowmode': {
      const seconds = options.getInteger('seconds');
      await channel.setRateLimitPerUser(seconds, auditReason);
      return finish(`Slowmode set to **${seconds} seconds**.`);
    }

    case 'lock':
    case 'unlock':
      // null returns the permission to its default
      await channel.permissionOverwrites.edit(
        guild.roles.everyone,
        { SendMessages: name === 'lock' ? false : null },
        { reason: auditReason }
      );
      return finish(`Channel **${name}ed**.`);

    case 'hide':
    case 'unhide':
      await channel.permissionOverwrites.edit(
        guild.roles.everyone,
        { ViewChannel: name === 'hide' ? false : null },
        { reason: auditReason }
      );
      return finish(`Channel **${name === 'hide' ? 'hidden' : 'visibility reset'}**.`);

    case 'nick': {
      if (!member?.manageable) return fail('I cannot change this nickname.');
      const nickname = options.getString('nickname');
      await member.setNickname(nickname, auditReason);
      return finish(`Nickname for ${user} ${nickname ? `set to **${safeText(nickname)}**` : 'reset'}.`);
    }

    case 'role': {
      const action = options.getSubcommand();
      const role = options.getRole('role');
      if (!member) return fail('That user is not in the server.');
      if (!role.editable) return fail('I cannot manage that role. Move my role above it.');
      if (actor.id !== guild.ownerId && actor.roles.highest.comparePositionTo(role) <= 0) {
        return fail('You can only manage roles below your highest role.');
      }
      await member.roles[action](role, auditReason);
      return finish(`${role} ${action === 'add' ? 'given to' : 'removed from'} ${user}.`);
    }

    case 'vckick':
    case 'vcmute':
    case 'vcunmute':
      if (!member?.voice.channel) return fail('That member is not in a voice channel.');
      if (name === 'vckick') await member.voice.disconnect(auditReason);
      else await member.voice.setMute(name === 'vcmute', auditReason);
      return finish(`\`/${name}\` used on ${user}.`);

    case 'announce': {
      const target = options.getChannel('channel') || channel;
      await target.send({
        ...v2Options(createPanel(
          safeText(options.getString('title')),
          safeText(options.getString('message')),
          banner('ANNOUNCEMENT_BANNER')
        )),
        allowedMentions: { parse: [] },
      });
      return finish(`Announcement posted in ${target}.`);
    }

    case 'poll':
      await channel.send({
        poll: {
          question: { text: options.getString('question') },
          answers: [
            { text: options.getString('option1') },
            { text: options.getString('option2') },
          ],
          duration: 24,
          allowMultiselect: false,
        },
      });
      return done('Poll posted. It runs for 24 hours.');

    case 'players':
    case 'queue': {
      const data = await getERLCData().catch(() => null);
      if (!data) return fail('Could not reach the ER:LC server.');
      if (name === 'queue') {
        return info('Server Queue', `**${getQueue(data).length}** player(s) waiting.`);
      }
      const players = getPlayers(data);
      const names = players.map(p => String(p.Player || 'Unknown').split(':')[0]);
      return info(
        'Players In-Game',
        `**${players.length}/${PLAYER_CAPACITY}**\n${safeText(names.join(', '))}`
      );
    }

    case 'membercount':
      return info('Member Count', `**${guild.memberCount}** members.`);

    case 'roleinfo': {
      const role = options.getRole('role');
      return info(
        'Role Information',
        `**Role:** ${role}\n**ID:** ${role.id}\n**Colour:** ${role.hexColor}\n` +
          `**Created:** <t:${Math.floor(role.createdTimestamp / 1000)}:F>`
      );
    }

    case 'help':
      return info(
        'Commands',
        commands.map(c => `\`/${c.name}\` ${c.description}`).join('\n') +
          '\n\n**Staff prefix commands:** `!dm` `!say` `!dashboard` `!verifypanel` ' +
          '`!sessionpanel` `!ticketpanel` `!prtypanel`'
      );
  }
}

// ==========================================
// PROMOTION AND INFRACTION PANELS
// ==========================================

function recordPanel(title, intro, fields) {
  return createPanel(
    title,
    `${intro}\n\n${fields.join('\n')}\n\n-# Michigan State Roleplay | Staff Records`,
    banner('STAFF_BANNER')
  );
}

// ==========================================
// SLASH COMMANDS
// ==========================================

const commands = [
  ...moderationCommands(),
  ...utilityCommands(),

  new SlashCommandBuilder()
    .setName('session-start')
    .setDescription('Post a session vote. Four votes are required.'),

  new SlashCommandBuilder()
    .setName('session-shutdown')
    .setDescription('Announce a session shutdown.'),

  new SlashCommandBuilder()
    .setName('session-status')
    .setDescription('View the current session status.'),

  new SlashCommandBuilder()
    .setName('ping')
    .setDescription('Check the bot latency.'),

  new SlashCommandBuilder()
    .setName('userinfo')
    .setDescription('View information about a member.')
    .addUserOption(o =>
      o.setName('user').setDescription('Member to inspect')
    ),

  new SlashCommandBuilder()
    .setName('avatar')
    .setDescription('View a member avatar.')
    .addUserOption(o =>
      o.setName('user').setDescription('Member')
    ),

  new SlashCommandBuilder()
    .setName('serverinfo')
    .setDescription('View Discord server information.'),

  new SlashCommandBuilder()
    .setName('8ball')
    .setDescription('Ask the magic 8 ball.')
    .addStringOption(o =>
      o.setName('question').setDescription('Your question').setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName('coinflip')
    .setDescription('Flip a coin.'),

  new SlashCommandBuilder()
    .setName('roll')
    .setDescription('Roll a dice.')
    .addIntegerOption(o =>
      o.setName('sides')
        .setDescription('Number of sides')
        .setMinValue(2)
        .setMaxValue(100)
    ),

  new SlashCommandBuilder()
    .setName('promote')
    .setDescription('Issue a promotion announcement.')
    .addUserOption(o =>
      o.setName('user').setDescription('Member promoted').setRequired(true)
    )
    .addStringOption(o =>
      o.setName('rank').setDescription('New rank').setRequired(true)
    )
    .addStringOption(o =>
      o.setName('reason').setDescription('Reason').setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName('infraction')
    .setDescription('Issue an employee infraction.')
    .addUserOption(o =>
      o.setName('user').setDescription('Member').setRequired(true)
    )
    .addStringOption(o =>
      o.setName('type')
        .setDescription('Infraction type')
        .setRequired(true)
        .addChoices(
          { name: 'Warning', value: 'Warning' },
          { name: 'Strike', value: 'Strike' },
          { name: 'Suspension', value: 'Suspension' },
          { name: 'Termination', value: 'Termination' }
        )
    )
    .addStringOption(o =>
      o.setName('reason').setDescription('Reason').setRequired(true)
    ),
];

// ==========================================
// REGISTER SLASH COMMANDS
// ==========================================

async function registerCommands() {
  if (!E.DISCORD_TOKEN || !E.CLIENT_ID) {
    throw new Error('DISCORD_TOKEN or CLIENT_ID is missing.');
  }

  const rest = new REST({ version: '10' }).setToken(E.DISCORD_TOKEN);

  const route = E.GUILD_ID
    ? Routes.applicationGuildCommands(E.CLIENT_ID, E.GUILD_ID)
    : Routes.applicationCommands(E.CLIENT_ID);

  await rest.put(route, {
    body: commands.map(command => command.toJSON()),
  });

  console.log('Slash commands registered.');
}

// ==========================================
// PREFIX COMMANDS
// ==========================================

// Usage: !dm @user your message   (a user ID also works)
async function handleDmCommand(message, content) {
  const match = content.match(/^!dm\s+(?:<@!?(\d+)>|(\d{17,20}))\s+([\s\S]+)$/i);
  const notice = text =>
    message.channel.send({ content: text, allowedMentions: { parse: [] } });

  if (!match) return notice('Usage: `!dm @user your message`');

  const userId = match[1] || match[2];

  // Only members of this server can be messaged
  const target = await message.guild.members.fetch(userId).catch(() => null);
  if (!target) return notice('That user is not in this server.');

  const sent = await target
    .send({
      content: `**Message from ${message.guild.name} staff:**\n${match[3].slice(0, 1800)}`,
      allowedMentions: { parse: [] },
    })
    .catch(() => null);

  if (!sent) return notice(`Could not DM ${target}. Their DMs may be closed.`);

  await message.delete().catch(() => {});
  await logAction(
    { guild: message.guild, user: message.author, channel: message.channel },
    `**DM sent to** ${target}\n**Message:** ${safeText(match[3], 1000)}`
  );
  return notice(`DM sent to ${target}.`);
}

client.on('messageCreate', async message => {
  if (!message.guild || message.author.bot) return;

  const content = message.content.trim();

  try {
    if (/^!dm(\s|$)/i.test(content)) {
      if (!isStaff(message.member)) return;

      await handleDmCommand(message, content);
      return;
    }

    if (content === `${PREFIX}dashboard`) {
      if (!isStaff(message.member)) return;

      await sendDashboardPanel(message.channel);
      await message.delete().catch(() => {});
      return;
    }

    if (content === `${PREFIX}verifypanel`) {
      if (!isStaff(message.member)) return;

      await sendVerificationPanel(message.channel);
      await message.delete().catch(() => {});
      return;
    }

    if (content === `${PREFIX}sessionpanel`) {
      if (!isStaff(message.member)) return;

      await sendSessionPanel(message.channel);
      await message.delete().catch(() => {});
      return;
    }

    if (content === `${PREFIX}ticketpanel`) {
      if (!isStaff(message.member)) return;

      await sendTicketPanel(message.channel);
      await message.delete().catch(() => {});
      return;
    }

    if (content === `${PREFIX}prtypanel`) {
      if (!isStaff(message.member)) return;

      await sendPriorityPanel(message.channel);
      await message.delete().catch(() => {});
      return;
    }

    if (content.startsWith(`${PREFIX}say `)) {
      if (!isStaff(message.member)) return;

      const text = content.slice(5).trim();
      if (!text) return;

      await message.delete().catch(() => {});

      await message.channel.send({
        content: safeText(text),
        allowedMentions: {
          parse: ['users', 'roles'],
        },
      });
    }
  } catch (error) {
    console.error('Prefix command error:', error);

    await message.channel
      .send('An error occurred while running that command.')
      .catch(() => {});
  }
});

// ==========================================
// INTERACTION HANDLER
// ==========================================

client.on('interactionCreate', async interaction => {
  try {
    // BUTTONS
    if (interaction.isButton()) {
      if (interaction.customId === 'session_refresh') {
        await interaction.deferUpdate();
        await refreshSessionMessage(interaction.message);
        return;
      }

      if (interaction.customId === 'session_vote') {
        return await handleSessionVote(interaction);
      }

      if (interaction.customId === 'ticket_claim') {
        return await handleTicketClaim(interaction);
      }

      if (interaction.customId === 'ticket_close') {
        return await handleTicketClose(interaction);
      }

      if (interaction.customId === 'ticket_transcript') {
        return await handleTicketTranscript(interaction);
      }

      if (interaction.customId === 'ticket_delete') {
        return await handleTicketDelete(interaction);
      }

      if (
        interaction.customId.startsWith('priority_approve_') ||
        interaction.customId.startsWith('priority_deny_')
      ) {
        return await handlePriorityDecision(interaction);
      }
    }

    // SELECT MENUS
    if (interaction.isStringSelectMenu()) {
      if (interaction.customId === 'dashboard_select') {
        return await handleDashboardSelect(interaction);
      }

      if (interaction.customId === 'ticket_create') {
        return await createTicket(interaction, interaction.values[0]);
      }

      if (interaction.customId === 'priority_request') {
        return await submitPriorityRequest(interaction);
      }
    }

    // SLASH COMMANDS
    if (!interaction.isChatInputCommand()) return;

    if (!interaction.inCachedGuild()) {
      return replyV2(interaction, errorMessage('Use commands inside the server.'));
    }

    const command = interaction.commandName;

    if (
      MOD_COMMANDS.includes(command) ||
      ADMIN_COMMANDS.includes(command) ||
      PUBLIC_COMMANDS.includes(command)
    ) {
      return await handleExtraCommand(interaction);
    }

    const staffCommands = [
      'promote',
      'infraction',
      'session-start',
      'session-shutdown',
    ];

    if (
      staffCommands.includes(command) &&
      !isStaff(interaction.member)
    ) {
      return replyV2(
        interaction,
        errorMessage('You do not have permission to use this command.')
      );
    }

    // SESSION START
    if (command === 'session-start') {
      const result = await sendSessionVote(interaction.channel);

      if (result.error) {
        return replyV2(
          interaction,
          errorMessage(result.error)
        );
      }

      return replyV2(
        interaction,
        successMessage(
          `The session vote has been posted in ${interaction.channel}.\n\n` +
          `Four unique votes are required to start the session.`
        )
      );
    }

    // SESSION SHUTDOWN
    if (command === 'session-shutdown') {
      return await shutdownSession(interaction);
    }

    // SESSION STATUS
    if (command === 'session-status') {
      const session = sessionVotes.get(interaction.guildId);

      let status = 'No session has been started.';
      let voteInfo = '';

      if (session) {
        if (session.status === 'pending') {
          status = 'Awaiting votes.';
          voteInfo = `**Votes:** ${session.votes.size}/${REQUIRED_SESSION_VOTES}`;
        } else if (session.status === 'active') {
          status = 'Session is active.';
          voteInfo = `**Votes:** ${session.votes.size}/${REQUIRED_SESSION_VOTES}`;
        } else if (session.status === 'shutdown') {
          status = 'Session has been shut down.';
        }
      }

      return replyV2(
        interaction,
        createPanel(
          'Michigan State Roleplay | Session Status',
          `**Status:** ${status}\n${voteInfo}`,
          banner('SESSION_BANNER'),
          [],
          false
        )
      );
    }

    if (command === 'ping') {
      return replyV2(
        interaction,
        createPanel('Pong!', `**API Latency:** ${client.ws.ping}ms`)
      );
    }

    if (command === 'userinfo') {
      const user = interaction.options.getUser('user') || interaction.user;

      const member = await interaction.guild.members
        .fetch(user.id)
        .catch(() => null);

      const container = createPanel(
        'User Information',
        `**Username:** ${user.tag}\n` +
          `**User ID:** ${user.id}\n` +
          `**Account Created:** <t:${Math.floor(user.createdTimestamp / 1000)}:F>\n` +
          `**Joined Server:** ${
            member
              ? `<t:${Math.floor(member.joinedTimestamp / 1000)}:F>`
              : 'Not a member'
          }`
      );

      return replyV2(interaction, container);
    }

    if (command === 'avatar') {
      const user = interaction.options.getUser('user') || interaction.user;

      const container = createPanel(
        'Avatar',
        `[Open full-size avatar](${user.displayAvatarURL({ size: 1024 })})`
      );

      return replyV2(interaction, container);
    }

    if (command === 'serverinfo') {
      const guild = interaction.guild;

      return replyV2(
        interaction,
        createPanel(
          'Server Information',
          `**Name:** ${guild.name}\n` +
            `**Members:** ${guild.memberCount}\n` +
            `**Created:** <t:${Math.floor(guild.createdTimestamp / 1000)}:F>\n` +
            `**Owner:** <@${guild.ownerId}>`
        )
      );
    }

    if (command === '8ball') {
      const answers = [
        'Absolutely!',
        'Definitely not.',
        'It is likely.',
        'Ask again later.',
        'Without a doubt.',
        'I would not count on it.',
        'Signs point to yes.',
      ];

      const answer = answers[Math.floor(Math.random() * answers.length)];

      return replyV2(
        interaction,
        createPanel(
          'Magic 8 Ball',
          `**Question:** ${safeText(interaction.options.getString('question'))}\n\n` +
            `**Answer:** ${answer}`
        )
      );
    }

    if (command === 'coinflip') {
      const result = Math.random() < 0.5 ? 'Heads' : 'Tails';

      return replyV2(
        interaction,
        createPanel('Coin Flip', `The result is **${result}**!`)
      );
    }

    if (command === 'roll') {
      const sides = interaction.options.getInteger('sides') || 6;
      const result = Math.floor(Math.random() * sides) + 1;

      return replyV2(
        interaction,
        createPanel('Dice Roll', `You rolled **${result}** (1-${sides}).`)
      );
    }

    if (command === 'promote') {
      const user = interaction.options.getUser('user');
      const rank = interaction.options.getString('rank');
      const reason = interaction.options.getString('reason');

      const container = recordPanel(
        'Employee Promotion',
        'A staff promotion has been issued!',
        [
          '## Promotion Information',
          `**User:** ${user}`,
          `**New Rank:** ${safeText(rank)}`,
          '',
          '## Reason',
          safeText(reason),
          '',
          `**Promoted by:** ${interaction.user}`,
          `**Date:** <t:${Math.floor(Date.now() / 1000)}:F>`,
        ]
      );

      const channel = await interaction.guild.channels
        .fetch(E.PROMOTION_CHANNEL_ID)
        .catch(() => null);

      if (!channel || !channel.isTextBased() || !channel.send) {
        return replyV2(
          interaction,
          errorMessage('Promotion channel is not configured.')
        );
      }

      await channel.send(v2Options(container));

      return replyV2(
        interaction,
        successMessage('Promotion announcement published.')
      );
    }

    if (command === 'infraction') {
      const user = interaction.options.getUser('user');
      const type = interaction.options.getString('type');
      const reason = interaction.options.getString('reason');

      const id = Math.random().toString(36).substring(2, 6).toUpperCase();

      const container = recordPanel(
        'Employee Infraction',
        'An infraction has been issued towards your account. Please review the details below and comply with the server rules.',
        [
          '## Infraction Information',
          `**User:** ${user}`,
          `**Infraction Type:** **${type}**`,
          '',
          '## Reason',
          `\`${safeText(reason, 500)}\``,
          '',
          `-# Infraction ID: ${id}`,
          `-# Issued by: ${interaction.user}`,
          `-# Date: <t:${Math.floor(Date.now() / 1000)}:F>`,
        ]
      );

      const channel = await interaction.guild.channels
        .fetch(E.INFRACTION_CHANNEL_ID)
        .catch(() => null);

      if (!channel || !channel.isTextBased() || !channel.send) {
        return replyV2(
          interaction,
          errorMessage('Infraction channel is not configured.')
        );
      }

      await channel.send(v2Options(container));

      const dm = await user.send(v2Options(container)).catch(() => null);

      return replyV2(
        interaction,
        successMessage(
          `Infraction published.\nMember DM: ${dm ? 'Delivered' : 'Could not deliver'}`
        )
      );
    }
  } catch (error) {
    console.error('Interaction error:', error);

    const code = getDiscordErrorCode(error);

    const message = String(code) === '60003'
      ? ticketCreationError(error)
      : `Something went wrong while processing this request.\n\n` +
        `**Error code:** ${code ?? 'Unknown'}\n` +
        'Please check the Railway logs.';

    await replyV2(
      interaction,
      errorMessage(message)
    ).catch(replyError => {
      console.error('Could not send interaction error response:', replyError);
    });
  }
});

// ==========================================
// ROTATING BOT STATUS (DISPLAY_STATUS)
// ==========================================

const STATUS_TYPES = {
  PLAYING: 0,
  STREAMING: 1,
  LISTENING: 2,
  WATCHING: 3,
  CUSTOM: 4,
  COMPETING: 5,
};

let statusIndex = 0;

// DISPLAY_STATUS holds several messages separated by |
// Falls back to the old BOT_STATUS variable, then the server name.
function getStatusMessages() {
  const raw = E.DISPLAY_STATUS || E.BOT_STATUS || 'Michigan State Roleplay';

  const messages = raw
    .split('|')
    .map(text => text.trim())
    .filter(Boolean);

  return messages.length ? messages : ['Michigan State Roleplay'];
}

function applyStatus() {
  const messages = getStatusMessages();
  const raw = messages[statusIndex % messages.length];
  statusIndex = (statusIndex + 1) % messages.length;

  const members = client.guilds.cache.reduce(
    (total, guild) => total + guild.memberCount,
    0
  );

  const text = raw.replace(/\{members\}/gi, String(members)).slice(0, 128);

  const type =
    STATUS_TYPES[
      String(E.DISPLAY_STATUS_TYPE || E.BOT_STATUS_TYPE || 'WATCHING')
        .toUpperCase()
    ] ?? 3;

  // Custom status uses the "state" field instead of a name
  const activity = type === 4
    ? { name: 'Custom Status', state: text, type }
    : { name: text, type };

  client.user.setPresence({
    activities: [activity],
    status: E.DISPLAY_STATUS_STATE || E.BOT_STATUS_STATE || 'online',
  });
}

// ==========================================
// READY
// ==========================================

client.once('clientReady', async () => {
  applyStatus();

  const statusMessages = getStatusMessages();

  if (statusMessages.length > 1) {
    // Discord limits presence updates, so never go below 15 seconds
    const intervalSeconds = Math.max(
      Number(E.DISPLAY_STATUS_INTERVAL) || 30,
      15
    );

    setInterval(applyStatus, intervalSeconds * 1000);
  }

  console.log(`Logged in as ${client.user.tag}`);
  console.log('Michigan State Roleplay Bot is ready!');
  console.log('Session panels will automatically refresh every 30 seconds.');
  console.log('Session voting requires four unique votes.');

  try {
    await registerCommands();
  } catch (error) {
    console.error('Command registration failed:', error);
  }

  setInterval(() => {
    refreshAllSessionPanels().catch(error => {
      console.error('Automatic session refresh error:', error);
    });
  }, SESSION_REFRESH_MS);
});

// ==========================================
// ERROR HANDLING
// ==========================================

process.on('unhandledRejection', error => {
  console.error('Unhandled rejection:', error);
});

process.on('uncaughtException', error => {
  console.error('Uncaught exception:', error);
});

// ==========================================
// LOGIN
// ==========================================

if (!E.DISCORD_TOKEN || !E.CLIENT_ID) {
  console.error('Missing DISCORD_TOKEN or CLIENT_ID in environment variables.');
  process.exit(1);
}

client.login(E.DISCORD_TOKEN).catch(error => {
  console.error('Discord login failed:', error);
  process.exit(1);
});
