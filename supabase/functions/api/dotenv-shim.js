// The Express code calls dotenv.config(); on Supabase, secrets are already environment variables.
export default { config() { return {}; } };
