import { EXPRESS, LabelledPair, TICK, bare, but, different, err, same } from "./pair";

// Other applications than in tuning.ts: booking, chat, video, sensors, a bank and a blog.
// The first held-out set. It was run once, for the first design of version 1: 85.3% precision, 72.5% recall.
// Since then it is part of the tuning set. Its labels were never changed.

const booking = err("TypeError", "Cannot read properties of null (reading 'checkIn')", "nightsBetween /srv/booking/src/domain/stay.ts:27:33", "priceStay /srv/booking/src/domain/pricing.ts:61:18",
  "async BookingService.create /srv/booking/src/services/bookingService.ts:104:21", "async /srv/booking/src/routes/bookings.ts:38:20", TICK);
const overlap = err("ConflictError", "Room 214 is already booked from 2026-03-04 to 2026-03-09", "assertFree /srv/booking/src/domain/calendar.ts:52:11", "async BookingService.create /srv/booking/src/services/bookingService.ts:97:7", TICK);
const socketClosed = err("Error", "WebSocket is not open: readyState 3 (CLOSED)", "WebSocket.send /srv/chat/node_modules/ws/lib/websocket.js:435:13", "broadcast /srv/chat/src/rooms/broadcast.ts:19:14",
  "Set.forEach <anonymous>", "Room.publish /srv/chat/src/rooms/room.ts:73:18", "onMessage /srv/chat/src/server.ts:58:10");
const ffmpeg = err("Error", "ffmpeg exited with code 1: /tmp/upload-83ab1f/source.mov: Invalid data found when processing input", "ChildProcess.<anonymous> /srv/video/src/transcode/ffmpeg.ts:44:16", "ChildProcess.emit node:events:517:28", "maybeClose node:internal/child_process:1098:16");
const reading = err("ZodError", "Expected number, received string at temperature", "handleResult /srv/iot/node_modules/zod/lib/types.js:29:23", "ZodObject.parse /srv/iot/node_modules/zod/lib/types.js:204:22", "decodeReading /srv/iot/src/ingest/decode.ts:16:25", "Consumer.onRecord /srv/iot/src/ingest/consumer.ts:41:20");
const transfer = err("InsufficientFundsError", "Account DE89370400440532013000 has 12.40 EUR, 250.00 EUR needed", "Ledger.debit /srv/bank/src/ledger/ledger.ts:88:13", "async transfer /srv/bank/src/usecases/transfer.ts:35:5", "async TransferController.post /srv/bank/src/http/transferController.ts:22:7");
const deadlock = err("error", "deadlock detected", "Parser.parseErrorMessage /srv/bank/node_modules/pg-protocol/dist/parser.js:285:98", "Socket.<anonymous> /srv/bank/node_modules/pg/lib/client.js:132:12", "async Ledger.lockAccounts /srv/bank/src/ledger/ledger.ts:41:5", "async transfer /srv/bank/src/usecases/transfer.ts:31:3");
const markdown = err("TypeError", "Cannot destructure property 'title' of 'post.meta' as it is undefined.", "renderPost /srv/blog/src/render/post.tsx:14:11", "renderPage /srv/blog/src/render/page.tsx:33:24", ...EXPRESS);
const template = err("ReferenceError", "authorName is not defined", "eval eval at compile (/srv/blog/node_modules/ejs/lib/ejs.js:662:12), <anonymous>:18:26", "post /srv/blog/node_modules/ejs/lib/ejs.js:703:17", "renderFeed /srv/blog/src/render/feed.ts:21:18");
const jwt = err("JsonWebTokenError", "invalid signature", "/srv/bank/node_modules/jsonwebtoken/verify.js:171:19", "getSecret /srv/bank/node_modules/jsonwebtoken/verify.js:97:14", "verifyToken /srv/bank/src/http/auth.ts:12:21", "requireUser /srv/bank/src/http/auth.ts:27:18");
const s3 = err("NoSuchKey", "The specified key does not exist.", "throwDefaultError /srv/video/node_modules/@smithy/smithy-client/dist-cjs/index.js:388:20", "async fetchSource /srv/video/src/storage/s3.ts:26:20", "async TranscodeJob.run /srv/video/src/transcode/job.ts:19:22");

export const firstHeldOut: LabelledPair[] = [
  // One fix solves both.
  same("lines moved by a new import", booking, but(booking, null, ["stay.ts:27:33", "stay.ts:28:33"], ["pricing.ts:61:18", "pricing.ts:66:18"])),
  same("deployed to another folder", booking, but(booking, null, ["/srv/booking/", "/home/deploy/releases/4182/"])),
  same("a developer's Windows machine", overlap, but(overlap, "Room 9 is already booked from 2027-01-01 to 2027-01-03", ["/srv/booking/src/domain/", "D:\\code\\booking\\src\\domain\\"], ["/srv/booking/src/services/", "D:\\code\\booking\\src\\services\\"])),
  same("another room and other dates", overlap, but(overlap, "Room 7 is already booked from 2026-12-30 to 2027-01-02")),
  same("compiled JavaScript", overlap, but(overlap, null, ["/src/domain/calendar.ts:52:11", "/dist/domain/calendar.js:38:15"], ["/src/services/bookingService.ts:97:7", "/dist/services/bookingService.js:71:9"])),
  same("a newer version of ws", socketClosed, but(socketClosed, "WebSocket is not open: readyState 2 (CLOSING)", ["websocket.js:435:13", "websocket.js:512:19"])),
  same("a closed socket in a private room", socketClosed, but(socketClosed, null, ["onMessage (/srv/chat/src/server.ts:58:10", "onDirectMessage (/srv/chat/src/server.ts:91:10"])),
  same("another broken upload", ffmpeg, but(ffmpeg, "ffmpeg exited with code 1: /tmp/upload-0c77de/source.mp4: Invalid data found when processing input")),
  same("another sensor field", reading, but(reading, "Expected number, received string at humidity")),
  same("another account and amount", transfer, but(transfer, "Account FR1420041010050500013M02606 has 0.00 EUR, 19.99 EUR needed")),
  same("a transfer from a scheduled job", transfer, err("InsufficientFundsError", "Account DE89370400440532013000 has 1.00 EUR, 30.00 EUR needed", "Ledger.debit /srv/bank/src/ledger/ledger.ts:88:13", "async transfer /srv/bank/src/usecases/transfer.ts:35:5", "async runStandingOrders /srv/bank/src/jobs/standingOrders.ts:18:7")),
  same("a deadlock in a container with another root", deadlock, but(deadlock, null, ["/srv/bank/", "/usr/src/app/"])),
  same("another post without front matter", markdown, but(markdown, null, ["post.tsx:14:11", "post.tsx:15:11"])),
  same("a template compiled again", template, but(template, null, ["<anonymous>:18:26", "<anonymous>:22:26"])),
  same("a token signed by the old key", jwt, but(jwt, null, ["auth.ts:27:18", "auth.ts:31:18"])),
  same("another missing video", s3, but(s3, null, ["job.ts:19:22", "job.ts:23:22"])),
  same("pnpm instead of npm", s3, but(s3, null, ["/srv/video/node_modules/@smithy/smithy-client/", "/srv/video/node_modules/.pnpm/@smithy+smithy-client@4.1.0/node_modules/@smithy/smithy-client/"])),
  same("the client sends the type as well", transfer, { ...transfer, errorType: "InsufficientFundsError" }),
  same("a source file read as an ES module", markdown, but(markdown, null, ["/srv/blog/src/", "file:///srv/blog/src/"])),
  same("a function that was made async", err("Error", "Mailbox is full", "deliver /srv/chat/src/mail/deliver.ts:33:11", "notifyOffline /srv/chat/src/rooms/offline.ts:12:3"),
    err("Error", "Mailbox is full", "async deliver /srv/chat/src/mail/deliver.ts:33:11", "async notifyOffline /srv/chat/src/rooms/offline.ts:12:3")),
  same("after the file was moved to another folder", err("Error", "Unknown codec", "pickCodec /srv/video/src/codec.ts:18:11", "plan /srv/video/src/transcode/plan.ts:40:17"),
    err("Error", "Unknown codec", "pickCodec /srv/video/src/transcode/codec.ts:18:11", "plan /srv/video/src/transcode/plan.ts:40:17")),
  same("after a helper was extracted", err("RangeError", "Invalid count value: -1", "String.repeat <anonymous>", "padCode /srv/bank/src/format/iban.ts:9:14", "formatIban /srv/bank/src/format/iban.ts:22:10"),
    err("RangeError", "Invalid count value: -2", "String.repeat <anonymous>", "pad /srv/bank/src/format/pad.ts:3:14", "padCode /srv/bank/src/format/iban.ts:9:10", "formatIban /srv/bank/src/format/iban.ts:22:10")),
  same("a sensor id in a string", bare("Sensor 88 sent no data for 600 seconds"), bare("Sensor 1204 sent no data for 1800 seconds")),
  same("another device id in hex", bare("Device 00a1b2c3d4 rejected: firmware too old"), bare("Device ffee001122 rejected: firmware too old")),
  same("another user's address", bare("SMTP 550: mailbox lena@mail.example unavailable"), bare("SMTP 550: mailbox j.doe+news@corp.example unavailable")),
  same("another request id", bare("Request 7d9f3c1e-1111-4222-8333-944455556666 timed out"), bare("Request 0a0b0c0d-aaaa-4bbb-8ccc-ddddeeeeffff timed out")),
  same("another feed URL", bare("Feed https://news.example/rss.xml is not valid XML"), bare("Feed https://blog.example/atom?page=2 is not valid XML")),
  same("another name without quotes", bare("User maria is not a member of room lobby"), bare("User tom is not a member of room support")),
  same("another host that can't be found", err("Error", "getaddrinfo ENOTFOUND push-eu.example.net", "GetAddrInfoReqWrap.onlookup [as oncomplete] node:dns:107:26"), err("Error", "getaddrinfo ENOTFOUND push-us.example.net", "GetAddrInfoReqWrap.onlookup [as oncomplete] node:dns:107:26")),
  same("a test database on random ports refuses", err("Error", "connect ECONNREFUSED 127.0.0.1:50112", "TCPConnectWrap.afterConnect [as oncomplete] node:net:1555:16"), err("Error", "connect ECONNREFUSED 127.0.0.1:50940", "TCPConnectWrap.afterConnect [as oncomplete] node:net:1555:16")),
  same("another quoted table", err("error", 'relation "sessions_2026_01" does not exist', "Parser.parseErrorMessage /srv/chat/node_modules/pg-protocol/dist/parser.js:285:98", "Socket.<anonymous> /srv/chat/node_modules/pg/lib/client.js:132:12"),
    err("error", 'relation "sessions_2026_02" does not exist', "Parser.parseErrorMessage /srv/chat/node_modules/pg-protocol/dist/parser.js:285:98", "Socket.<anonymous> /srv/chat/node_modules/pg/lib/client.js:132:12")),
  same("a longer path through the same parser", err("Error", "Unexpected end of block", "parseBlock /srv/blog/src/markdown/parse.ts:70:13", "parseBlock /srv/blog/src/markdown/parse.ts:81:7", "parseBlock /srv/blog/src/markdown/parse.ts:81:7", "parse /srv/blog/src/markdown/parse.ts:12:10", "renderPost /srv/blog/src/render/post.tsx:9:16"),
    err("Error", "Unexpected end of block", "parseBlock /srv/blog/src/markdown/parse.ts:70:13", "parseBlock /srv/blog/src/markdown/parse.ts:81:7", "parse /srv/blog/src/markdown/parse.ts:12:10", "renderPost /srv/blog/src/render/post.tsx:9:16")),
  same("a class whose instance was wrapped", err("Error", "Tariff not loaded", "TariffTable.lookup /srv/bank/src/fees/tariffs.ts:25:13", "feeFor /srv/bank/src/fees/fee.ts:11:24"),
    err("Error", "Tariff not loaded", "Proxy.lookup /srv/bank/src/fees/tariffs.ts:25:13", "feeFor /srv/bank/src/fees/fee.ts:11:24")),
  same("a webpack build in development", err("Error", "Missing locale", "getLocale webpack-internal:///(rsc)/./src/i18n/locale.ts:14:15", "Layout webpack-internal:///(rsc)/./src/app/layout.tsx:20:63"),
    err("Error", "Missing locale", "getLocale /srv/blog/src/i18n/locale.ts:12:9", "Layout /srv/blog/src/app/layout.tsx:16:18")),
  same("a Python service without frames we read", { message: "KeyError: 'device_1881'", stackTrace: 'Traceback (most recent call last):\n  File "/srv/iot/worker.py", line 40, in run\n    handler = handlers[name]\nKeyError: \'device_1881\'' },
    { message: "KeyError: 'device_42'", stackTrace: 'Traceback (most recent call last):\n  File "/srv/iot/worker.py", line 44, in run\n    handler = handlers[name]\nKeyError: \'device_42\'' }),
  same("a date in the message", bare("No exchange rate for 2026-02-28"), bare("No exchange rate for 2026-03-01")),
  same("a size with a unit", bare("Upload of 1048577 bytes exceeds the limit"), bare("Upload of 20971520 bytes exceeds the limit")),
  same("a function reached from a timer", err("Error", "Lease lost", "Lease.renew /srv/video/src/queue/lease.ts:30:13", "Timeout._onTimeout /srv/video/src/queue/lease.ts:17:12", "listOnTimeout node:internal/timers:569:17"),
    err("Error", "Lease lost", "Lease.renew /srv/video/src/queue/lease.ts:30:13", "Timeout._onTimeout /srv/video/src/queue/lease.ts:18:12", "process.processTimers node:internal/timers:512:7")),
  same("minified function names of two builds", err("TypeError", "Cannot read properties of undefined (reading 'avatar')", "a /srv/chat/build/index.4be1aa07.js:2:91834", "u /srv/chat/build/index.4be1aa07.js:2:77120"),
    err("TypeError", "Cannot read properties of undefined (reading 'avatar')", "n /srv/chat/build/index.77cd0912.js:2:90211", "s /srv/chat/build/index.77cd0912.js:2:76554")),
  same("a cancelled download", err("AbortError", "This operation was aborted", "node:internal/deps/undici/undici:13502:13", "async download /srv/video/src/storage/download.ts:15:20"), err("AbortError", "This operation was aborted", "node:internal/deps/undici/undici:12345:13", "async download /srv/video/src/storage/download.ts:17:20")),

  // Two bugs.
  different("null in two parts of booking", booking, err("TypeError", "Cannot read properties of null (reading 'checkIn')", "formatStay /srv/booking/src/mail/confirmation.ts:18:30", "async sendConfirmation /srv/booking/src/mail/confirmation.ts:44:16", TICK)),
  different("two conflicts", overlap, err("ConflictError", "Room 214 is already booked from 2026-03-04 to 2026-03-09", "assertFree /srv/booking/src/domain/calendar.ts:52:11", "async importChannelBookings /srv/booking/src/jobs/channelImport.ts:77:9", TICK)),
  different("room and guest", err("Error", "Not found", "RoomRepository.byId /srv/booking/src/repositories/rooms.ts:14:13"), err("Error", "Not found", "GuestRepository.byId /srv/booking/src/repositories/guests.ts:14:13")),
  different("two senders on a closed socket", socketClosed, err("Error", "WebSocket is not open: readyState 3 (CLOSED)", "WebSocket.send /srv/chat/node_modules/ws/lib/websocket.js:435:13", "sendTyping /srv/chat/src/presence/typing.ts:11:10", "Timeout._onTimeout /srv/chat/src/presence/typing.ts:29:7")),
  different("ffmpeg and ffprobe", ffmpeg, err("Error", "ffprobe exited with code 1: /tmp/upload-83ab1f/source.mov: Invalid data found when processing input", "ChildProcess.<anonymous> /srv/video/src/transcode/ffprobe.ts:31:16", "ChildProcess.emit node:events:517:28")),
  different("ffmpeg out of disk", ffmpeg, but(ffmpeg, "ffmpeg exited with code 1: av_interleaved_write_frame(): No space left on device")),
  different("two decoders", reading, err("ZodError", "Expected number, received string at temperature", "handleResult /srv/iot/node_modules/zod/lib/types.js:29:23", "ZodObject.parse /srv/iot/node_modules/zod/lib/types.js:204:22", "decodeForecast /srv/iot/src/weather/forecast.ts:22:25")),
  different("debit and credit", transfer, err("Error", "Account DE89370400440532013000 is closed", "Ledger.credit /srv/bank/src/ledger/ledger.ts:109:13", "async transfer /srv/bank/src/usecases/transfer.ts:36:5")),
  different("two reasons in one debit", transfer, err("InsufficientFundsError", "Daily limit of 1000.00 EUR reached", "Ledger.debit /srv/bank/src/ledger/ledger.ts:94:13", "async transfer /srv/bank/src/usecases/transfer.ts:35:5", "async TransferController.post /srv/bank/src/http/transferController.ts:22:7")),
  different("two deadlocks", deadlock, err("error", "deadlock detected", "Parser.parseErrorMessage /srv/bank/node_modules/pg-protocol/dist/parser.js:285:98", "Socket.<anonymous> /srv/bank/node_modules/pg/lib/client.js:132:12", "async closeMonth /srv/bank/src/jobs/closing.ts:52:5")),
  different("two missing properties in two views", markdown, err("TypeError", "Cannot destructure property 'title' of 'post.meta' as it is undefined.", "buildSitemap /srv/blog/src/seo/sitemap.ts:10:13", "async writeSitemap /srv/blog/src/jobs/sitemap.ts:6:16")),
  different("signature and expiry", jwt, err("TokenExpiredError", "jwt expired", "/srv/bank/node_modules/jsonwebtoken/verify.js:190:21", "getSecret /srv/bank/node_modules/jsonwebtoken/verify.js:97:14", "verifyToken /srv/bank/src/http/auth.ts:12:21", "requireUser /srv/bank/src/http/auth.ts:27:18")),
  different("two missing keys", s3, err("NoSuchKey", "The specified key does not exist.", "throwDefaultError /srv/video/node_modules/@smithy/smithy-client/dist-cjs/index.js:388:20", "async fetchThumbnail /srv/video/src/storage/s3.ts:48:20", "async PreviewController.get /srv/video/src/http/preview.ts:15:17")),
  different("source missing for two jobs", s3, err("NoSuchKey", "The specified key does not exist.", "throwDefaultError /srv/video/node_modules/@smithy/smithy-client/dist-cjs/index.js:388:20", "async fetchSource /srv/video/src/storage/s3.ts:26:20", "async SubtitleJob.run /srv/video/src/subtitles/job.ts:21:22")),
  different("two parsers", err("SyntaxError", "Unexpected end of JSON input", "JSON.parse <anonymous>", "readConfig /srv/iot/src/config.ts:9:22"), err("SyntaxError", "Unexpected end of JSON input", "JSON.parse <anonymous>", "readState /srv/iot/src/state/store.ts:17:22")),
  different("two handlers in one file", err("Error", "Body is empty", "/srv/chat/src/routes/messages.ts:15:13", ...EXPRESS), err("Error", "Body is empty", "/srv/chat/src/routes/reactions.ts:15:13", ...EXPRESS)),
  different("two anonymous handlers of one file", err("TypeError", "req.user is undefined", "/srv/chat/src/routes/messages.ts:15:13", ...EXPRESS), err("TypeError", "req.user is undefined", "/srv/chat/src/routes/messages.ts:64:13", ...EXPRESS)),
  different("a sensor that is silent and one that is wrong", bare("Sensor 88 sent no data for 600 seconds"), bare("Sensor 88 sent bad data for 600 seconds")),
  different("rejected for two reasons", bare("Device 00a1b2c3d4 rejected: firmware too old"), bare("Device 00a1b2c3d4 rejected: certificate revoked")),
  different("two SMTP answers", bare("SMTP 550: mailbox lena@mail.example unavailable"), bare("SMTP 421: too many connections")),
  different("two HTTP codes in a string", bare("Map tiles answered 404"), bare("Map tiles answered 503")),
  different("timed out and cancelled", bare("Request 7d9f3c1e-1111-4222-8333-944455556666 timed out"), bare("Request 7d9f3c1e-1111-4222-8333-944455556666 was cancelled")),
  different("two formats", bare("Feed https://news.example/rss.xml is not valid XML"), bare("Feed https://news.example/rss.xml has no entries")),
  different("not found and reset by the peer", err("Error", "getaddrinfo ENOTFOUND push-eu.example.net", "GetAddrInfoReqWrap.onlookup [as oncomplete] node:dns:107:26"), err("Error", "read ECONNRESET", "TLSWrap.onStreamRead node:internal/stream_base_commons:216:20")),
  different("two missing database objects", err("error", 'relation "rooms" does not exist', "Parser.parseErrorMessage /srv/chat/node_modules/pg-protocol/dist/parser.js:285:98"), err("error", 'column "topic" does not exist', "Parser.parseErrorMessage /srv/chat/node_modules/pg-protocol/dist/parser.js:285:98")),
  different("two types without frames", bare("fetch failed", "TypeError"), bare("fetch failed", "AbortError")),
  different("one helper, two callers with wrong input", err("TypeError", "date.getTime is not a function", "toIso /srv/iot/src/lib/time.ts:4:15", "saveReading /srv/iot/src/store/readings.ts:21:14"), err("TypeError", "date.getTime is not a function", "toIso /srv/iot/src/lib/time.ts:4:15", "scheduleReport /srv/iot/src/reports/schedule.ts:33:20")),
  different("lock and unlock", err("Error", "Lock is not held", "Lock.release /srv/video/src/queue/lock.ts:40:13", "async Worker.finish /srv/video/src/queue/worker.ts:61:5"), err("Error", "Lock is not held", "Lock.extend /srv/video/src/queue/lock.ts:29:13", "async Worker.tick /srv/video/src/queue/worker.ts:48:5")),
  different("two enums", err("Error", "Unreachable: undefined", "assertNever /srv/bank/src/lib/never.ts:2:9", "statusLabel /srv/bank/src/ui/status.ts:19:14"), err("Error", "Unreachable: undefined", "assertNever /srv/bank/src/lib/never.ts:2:9", "currencySymbol /srv/bank/src/ui/currency.ts:25:14")),
  different("a getter and a setter", err("TypeError", "Cannot read properties of undefined (reading 'theme')", "get Settings.theme [as theme] /srv/chat/src/settings.ts:12:26", "renderHeader /srv/chat/src/ui/header.ts:8:30"), err("TypeError", "Cannot set properties of undefined (setting 'theme')", "set Settings.theme [as theme] /srv/chat/src/settings.ts:16:21", "saveTheme /srv/chat/src/ui/themePicker.ts:14:20")),
  different("two libraries fail in one job", err("Error", "Input buffer contains unsupported image format", "Sharp.toBuffer /srv/video/node_modules/sharp/lib/output.js:163:17", "async makePoster /srv/video/src/poster.ts:12:3"), err("TimeoutError", "Navigation timeout of 30000 ms exceeded", "LifecycleWatcher.<anonymous> /srv/video/node_modules/puppeteer/lib/LifecycleWatcher.js:167:26", "async makePoster /srv/video/src/poster.ts:12:3")),
  different("two fields missing in two forms", err("ValidationError", "email is required", "check /srv/booking/src/lib/validate.ts:6:11", "parseGuest /srv/booking/src/http/guestForm.ts:9:3"), err("ValidationError", "email is required", "check /srv/booking/src/lib/validate.ts:6:11", "parseAgency /srv/booking/src/http/agencyForm.ts:9:3")),
  different("start and shutdown", err("Error", "Pool is closed", "Pool.query /srv/iot/src/db/pool.ts:18:11", "async migrate /srv/iot/src/start.ts:22:3"), err("Error", "Pool is closed", "Pool.query /srv/iot/src/db/pool.ts:18:11", "async flush /srv/iot/src/stop.ts:9:3")),
  different("two strings about disks", bare("Disk /dev/sda1 is 95% full"), bare("Disk /dev/sda1 is read-only")),
  different("two numbers that matter", bare("Exit code 137"), bare("Exit code 1")),
];
