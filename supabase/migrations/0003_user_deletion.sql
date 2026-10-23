-- Deleting a user must not be blocked by records they merely created. Keep the records
-- (a ticket stays checked in, a blast stays in the history) and drop the reference.
-- Found by an end-to-end test: an organizer who had checked in a guest could not be deleted.

alter table public.tickets
  drop constraint tickets_checked_in_by_fkey,
  add constraint tickets_checked_in_by_fkey foreign key (checked_in_by) references auth.users (id) on delete set null;

alter table public.blasts
  drop constraint blasts_created_by_fkey,
  add constraint blasts_created_by_fkey foreign key (created_by) references auth.users (id) on delete set null;

alter table public.payouts
  drop constraint payouts_requested_by_fkey,
  add constraint payouts_requested_by_fkey foreign key (requested_by) references auth.users (id) on delete set null;
