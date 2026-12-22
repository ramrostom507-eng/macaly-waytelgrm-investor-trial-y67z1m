import { cronJobs } from "convex/server"
import { internal } from "./_generated/api"

const crons = cronJobs()
// Push delivery records are kept 14 days.
crons.interval("purge old push deliveries", { hours: 1 }, internal.push.purgeOld, {})
export default crons
