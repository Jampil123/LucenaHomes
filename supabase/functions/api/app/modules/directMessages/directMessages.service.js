// GENERATED from services/api/src/modules/directMessages/directMessages.service.js by services/api/scripts/build-edge.mjs — do not edit.
import supabase from '../../config/supabase.js';
/**
 * services/api/src/modules/directMessages/directMessages.service.js
 * 1:1 messages between two active members of the same group (see
 * 0050_direct_messages.sql). "officers" and "general" (chat.service.js) are
 * shared rooms; a DM's channel is just the (sender, recipient) pair.
 */

const DEFAULT_LIMIT = 30;
const MAX_LIMIT = 100;

async function isActiveMember(groupId, memberId) {
  const { data, error } = await supabase
    .from('memberships')
    .select('id')
    .eq('group_id', groupId)
    .eq('member_id', memberId)
    .eq('status', 'active')
    .maybeSingle();
  if (error) throw error;
  return !!data;
}

// Newest-first page of the conversation between memberId and otherId,
// optionally before a cursor — mirrors chat.service.js's listMessages.
async function listConversation({ groupId, memberId, otherId, limit, before }) {
  const pageSize = Math.min(Number(limit) || DEFAULT_LIMIT, MAX_LIMIT);
  let query = supabase
    .from('direct_messages')
    .select('id, group_id, sender_id, recipient_id, sender_name, body, image_url, created_at')
    .eq('group_id', groupId)
    .or(`and(sender_id.eq.${memberId},recipient_id.eq.${otherId}),and(sender_id.eq.${otherId},recipient_id.eq.${memberId})`)
    .order('created_at', { ascending: false })
    .limit(pageSize);

  if (before) query = query.lt('created_at', before);

  const { data, error } = await query;
  if (error) throw error;
  return data;
}

// Bounds the scan; far more history than any group's chat list ever needs to find each partner's latest.
const LATEST_SCAN_LIMIT = 1000;

// The newest message in each of the caller's conversations, keyed by the other member's id —
// one query for the chat list's unread badge instead of one request per member.
async function latestPerConversation({ groupId, memberId }) {
  const { data, error } = await supabase
    .from('direct_messages')
    .select('id, group_id, sender_id, recipient_id, sender_name, body, image_url, created_at')
    .eq('group_id', groupId)
    .or(`sender_id.eq.${memberId},recipient_id.eq.${memberId}`)
    .order('created_at', { ascending: false })
    .limit(LATEST_SCAN_LIMIT);
  if (error) throw error;
  const latest = {};
  for (const m of data) {
    const other = m.sender_id === memberId ? m.recipient_id : m.sender_id;
    if (!latest[other]) latest[other] = m;
  }
  return latest;
}

async function sendDirectMessage({ groupId, senderId, senderName, recipientId, body, imageUrl }) {
  const { data, error } = await supabase
    .from('direct_messages')
    .insert({
      group_id: groupId, sender_id: senderId, recipient_id: recipientId,
      sender_name: senderName, body, image_url: imageUrl ?? null,
    })
    .select('id, group_id, sender_id, recipient_id, sender_name, body, image_url, created_at')
    .single();
  if (error) throw error;
  return data;
}

const __exports = { isActiveMember, listConversation, latestPerConversation, sendDirectMessage };
export default __exports;
export { isActiveMember, listConversation, latestPerConversation, sendDirectMessage };
