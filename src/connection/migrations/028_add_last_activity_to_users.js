module.exports = {
  name: "028_add_last_activity_to_users",
  async up(QueryDatabase) {
    await QueryDatabase(`
      ALTER TABLE public.users
        ADD COLUMN IF NOT EXISTS last_activity_at TIMESTAMPTZ DEFAULT NULL;
    `);
  },
};
