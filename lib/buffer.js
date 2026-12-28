import { ApiError, requestJson } from './http.js';

const API = process.env.BUFFER_API_BASE || 'https://api.buffer.com';

async function gql(query, variables = {}) {
  const key = process.env.BUFFER_API_KEY;
  if (!key) throw new ApiError('Falta configurar BUFFER_API_KEY.', { status: 500 });
  let body;
  try {
    body = await requestJson('Buffer', API, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({ query, variables }),
    });
  } catch (e) {
    e.auth = false; // Una clave de Buffer inválida no es un problema de la cuenta de X.
    throw e;
  }
  if (body.errors?.length) {
    const { message, extensions } = body.errors[0];
    const code = extensions?.code;
    if (code === 'UNAUTHORIZED') throw new ApiError('Buffer rechazó la clave. Revisá BUFFER_API_KEY.');
    throw new ApiError(`Buffer: ${message}`, { uncertain: !code || code === 'UNEXPECTED' });
  }
  return body.data;
}

/** Busca entre los canales de Buffer el de X que corresponde al usuario. */
export async function findChannel(handle) {
  const { account } = await gql('query { account { organizations { id } } }');
  for (const { id } of account.organizations) {
    const { channels } = await gql(`query ($id: OrganizationId!) {
      channels(input: { organizationId: $id }) { id name service isDisconnected isLocked } }`, { id });
    const channel = channels.find((c) => c.service === 'twitter' &&
      c.name.replace(/^@/, '').toLowerCase() === handle.toLowerCase());
    if (!channel) continue;
    if (channel.isDisconnected || channel.isLocked) {
      throw new ApiError(`Buffer tiene a @${handle} desconectada o bloqueada. Revisala en Buffer.`, { status: 409 });
    }
    return { channel_id: channel.id, organization_id: id };
  }
  throw new ApiError(`No encontré a @${handle} en Buffer. Conectala ahí primero.`, { status: 404 });
}

export async function schedule({ channelId, text, dueAt, ai, label }) {
  const { createPost } = await gql(`mutation ($input: CreatePostInput!) {
    createPost(input: $input) {
      ... on PostActionSuccess { post { id } }
      ... on MutationError { message }
    } }`, {
    input: {
      channelId, text, dueAt, assets: [], mode: 'customScheduled', schedulingType: 'automatic',
      needsApproval: false, aiAssisted: ai, metadata: { twitter: { isAiGenerated: label } },
    },
  });
  if (!createPost.post) throw new ApiError(`Buffer: ${createPost.message}`);
  return createPost.post.id;
}

export async function cancel(id) {
  const { deletePost } = await gql(`mutation ($id: PostId!) {
    deletePost(input: { id: $id }) { __typename ... on MutationError { message } } }`, { id });
  if (deletePost.message) throw new ApiError(`Buffer: ${deletePost.message}`);
}

const query = (metrics) => `query ($org: OrganizationId!, $channel: ChannelId!) {
  channel(input: { id: $channel }) { isDisconnected isLocked }
  posts(first: 50, input: {
    organizationId: $org, sort: [{ field: dueAt, direction: desc }],
    filter: { channelIds: [$channel], status: [sent, sending, scheduled, error] }
  }) { edges { node { id text status dueAt sentAt externalLink error { message } ${metrics} } } } }`;

export async function activity(account) {
  const vars = { org: account.organization_id, channel: account.channel_id };
  let data;
  try {
    data = await gql(query('metrics { type value }'), vars);
  } catch {
    // El plan gratuito puede no dar estadísticas de X: en ese caso se piden solo los posteos.
    data = await gql(query(''), vars);
  }
  return { usable: !data.channel.isDisconnected && !data.channel.isLocked, posts: data.posts.edges.map((e) => e.node) };
}

export function toPost(p) {
  const metric = (...types) => {
    const found = (p.metrics ?? []).filter((m) => types.includes(m.type));
    return found.length ? found.reduce((sum, m) => sum + m.value, 0) : null;
  };
  return {
    id: p.id, kind: 'post', text: p.text, url: p.externalLink, created_at: new Date(p.sentAt ?? p.dueAt).toISOString(),
    likes: metric('likes', 'reactions'), replies: metric('comments'),
    shares: metric('reposts', 'quotes', 'shares'), views: metric('impressions', 'views'),
  };
}
