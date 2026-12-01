-- ============================================================================
-- Migration 0222 — Counsel Growth AI: staff can delete a website conversation.
--
-- A platform owner / administrator may delete a chat (its messages go with
-- it). If the visitor became a lead, the lead and the copy of the transcript
-- on the lead's history are kept.
-- ============================================================================

drop policy if exists webchat_sessions_delete on growth.webchat_sessions;
create policy webchat_sessions_delete on growth.webchat_sessions for delete to authenticated using (growth.can_admin());
grant delete on growth.webchat_sessions to authenticated;

notify pgrst, 'reload schema';
