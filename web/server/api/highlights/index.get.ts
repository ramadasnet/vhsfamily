/** Whether this server makes films in the cloud. Public: the terms and the privacy policy only describe it when it does. */
export default defineEventHandler(() => ({available: !!cloudSettings()}))
