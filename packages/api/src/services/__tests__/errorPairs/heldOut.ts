import { EXPRESS, LabelledPair, TICK, bare, but, different, err, same } from "./pair";

// Applications that no other set uses: music streaming, an airport, a law firm, a farm, ticket sales and a
// build server. Written and committed before the third design of version 1. Used only to measure: don't adjust
// the grouping to these pairs, and don't change a label after a run.

const track = err("Error", "Track 7Hq2 is not licensed in NO", "assertLicensed /var/music/src/licensing/check.ts:41:11", "async openStream /var/music/src/playback/stream.ts:27:5", "async PlaybackController.start /var/music/src/http/playback.ts:33:18", TICK);
const playlist = err("TypeError", "Cannot read properties of undefined (reading 'tracks')", "shuffle /var/music/src/playlists/shuffle.ts:12:31", "PlaylistService.play /var/music/src/playlists/service.ts:80:19", "async /var/music/src/http/playlists.ts:52:9");
const gate = err("AssignmentError", "Gate B22 is occupied until 14:35", "assignGate /var/airport/src/gates/assign.ts:66:11", "Planner.place /var/airport/src/planning/planner.ts:118:14", "async replan /var/airport/src/planning/replan.ts:39:9");
const flight = err("Error", "No crew for flight LH1832", "assembleCrew /var/airport/src/crew/assemble.ts:29:11", "async prepareFlight /var/airport/src/flights/prepare.ts:45:16", TICK);
const contract = err("Error", "Clause Liability refers to a missing definition", "resolveReference /var/law/src/documents/references.ts:58:13", "renderClause /var/law/src/documents/render.ts:91:20", "renderDocument /var/law/src/documents/render.ts:30:12");
const pdf = err("Error", "Command failed: pdftotext /var/uploads/2026/11/brief-88.pdf", "genericNodeError node:internal/errors:984:15", "ChildProcess.exithandler node:child_process:422:12", "async extractText /var/law/src/import/pdf.ts:19:22", "async importFile /var/law/src/import/import.ts:44:15");
const moisture = err("ValidationError", "Moisture 140% on field North is impossible", "parseSample /var/farm/src/soil/sample.ts:24:11", "async ingestSamples /var/farm/src/soil/ingest.ts:17:20");
const pump = err("Error", "Pump did not start: overcurrent", "Pump.start /var/farm/src/irrigation/pump.ts:52:13", "async runSchedule /var/farm/src/irrigation/schedule.ts:71:7", "async tick /var/farm/src/irrigation/schedule.ts:22:5");
const seat = err("SeatTakenError", "Seat 12F was sold a moment ago", "reserveSeat /var/tickets/src/seats/reserve.ts:47:11", "async checkout /var/tickets/src/sales/checkout.ts:62:18", "async CheckoutController.post /var/tickets/src/http/checkout.ts:29:20");
const payment = err("StripeCardError", "Your card was declined.", "generate /var/tickets/node_modules/stripe/cjs/Error.js:10:20", "async capturePayment /var/tickets/src/sales/payment.ts:35:22", "async checkout /var/tickets/src/sales/checkout.ts:70:5");
const build = err("Error", "Step compile exited with code 2", "runStep /var/ci/src/runner/step.ts:88:13", "async runJob /var/ci/src/runner/job.ts:54:9", "async Agent.work /var/ci/src/agent.ts:37:7");
const clone = err("Error", "fatal: repository 'https://git.example/team/app.git' not found", "gitError /var/ci/src/git/exec.ts:31:12", "async cloneRepository /var/ci/src/git/clone.ts:18:5", "async runJob /var/ci/src/runner/job.ts:41:5");

export const heldOut: LabelledPair[] = [
  // One fix solves both.
  same("music: another track and country", track, but(track, "Track 0aZZ9 is not licensed in JP")),
  same("music: a track that is downloaded", track, but(track, null, ["async openStream (/var/music/src/playback/stream.ts:27:5)", "async download (/var/music/src/playback/download.ts:19:5)"])),
  same("music: a formatted source file", playlist, but(playlist, null, ["shuffle.ts:12:31", "shuffle.ts:14:9"], ["service.ts:80:19", "service.ts:84:19"])),
  same("music: compiled to another folder", playlist, but(playlist, null, ["/src/playlists/shuffle.ts:12:31", "/dist/playlists/shuffle.js:9:28"], ["/src/playlists/service.ts:80:19", "/dist/playlists/service.js:55:19"], ["/src/http/playlists.ts:52:9", "/dist/http/playlists.js:40:9"])),
  same("music: the service became a function", playlist, but(playlist, null, ["PlaylistService.play", "playPlaylist"])),
  same("airport: another gate and time", gate, but(gate, "Gate A4 is occupied until 09:05")),
  same("airport: placed by hand", gate, but(gate, null, ["Planner.place (/var/airport/src/planning/planner.ts:118:14)", "async GateController.put (/var/airport/src/http/gates.ts:48:3)"])),
  same("airport: another flight", flight, but(flight, "No crew for flight AF7")),
  same("airport: on a developer's Mac", flight, but(flight, null, ["/var/airport/", "/Users/sam/code/airport/"])),
  same("law: another clause", contract, but(contract, "Clause Termination refers to a missing definition")),
  same("law: the file was moved", contract, but(contract, null, ["/src/documents/references.ts", "/src/references/resolve.ts"])),
  same("law: another upload", pdf, but(pdf, "Command failed: pdftotext /var/uploads/2026/12/contract_final.pdf")),
  same("law: on a newer Node.js", pdf, but(pdf, null, ["errors:984:15", "errors:1024:15"], ["child_process:422:12", "child_process:430:12"])),
  same("farm: another field and value", moisture, but(moisture, "Moisture -7% on field West is impossible")),
  same("farm: read from a file", moisture, but(moisture, null, ["async ingestSamples (/var/farm/src/soil/ingest.ts:17:20)", "importCsv (/var/farm/src/soil/csv.ts:33:14)"])),
  same("farm: the pump started from the app", pump, but(pump, null, ["async runSchedule (/var/farm/src/irrigation/schedule.ts:71:7)", "async PumpController.post (/var/farm/src/http/pumps.ts:21:3)"])),
  same("farm: the start method was renamed", pump, but(pump, null, ["Pump.start", "Pump.powerOn"])),
  same("tickets: another seat", seat, but(seat, "Seat 3A was sold a moment ago")),
  same("tickets: a standing place", seat, but(seat, "Seat BLOCK-C-118 was sold a moment ago")),
  same("tickets: another version of Stripe", payment, but(payment, null, ["/stripe/cjs/Error.js:10:20", "/stripe/cjs/Error.js:44:16"])),
  same("tickets: a gift card is paid the same way", payment, but(payment, null, ["async checkout (/var/tickets/src/sales/checkout.ts:70:5)", "async buyGiftCard (/var/tickets/src/sales/giftCard.ts:28:5)"])),
  same("build: in a container", build, but(build, null, ["/var/ci/", "/usr/src/app/"])),
  same("build: the type sent by the client", build, { ...build, errorType: "Error" }),
  same("build: another repository", clone, but(clone, "fatal: repository 'https://git.example/ops/tools.git' not found")),
  same("build: a file URL", clone, but(clone, null, ["/var/ci/src/", "file:///var/ci/src/"])),
  same("one bad date in two exports", err("RangeError", "Invalid time value", "Date.toISOString <anonymous>", "toRow /var/tickets/src/exports/sales.ts:40:29", "Array.map <anonymous>", "async exportSales /var/tickets/src/exports/sales.ts:18:20"), err("RangeError", "Invalid time value", "Date.toISOString <anonymous>", "toRow /var/tickets/src/exports/sales.ts:43:29", "Array.map <anonymous>", "async nightlyExport /var/tickets/src/jobs/nightly.ts:12:3")),
  same("nested folders of different depth", err("RangeError", "Maximum call stack size exceeded", "visit /var/law/src/search/walk.ts:9:3", "visit /var/law/src/search/walk.ts:14:5", "visit /var/law/src/search/walk.ts:14:5"), err("RangeError", "Maximum call stack size exceeded", "visit /var/law/src/search/walk.ts:9:3", "visit /var/law/src/search/walk.ts:14:5", "visit /var/law/src/search/walk.ts:14:5", "visit /var/law/src/search/walk.ts:14:5", "searchAll /var/law/src/search/search.ts:22:3")),
  same("an artist's name without quotes", bare("Biography of Nina Simone is empty"), bare("Biography of Miles Davis is empty")),
  same("a booking code", bare("Boarding pass X7KQ2P was used twice"), bare("Boarding pass PLM93A was used twice")),
  same("a case number", bare("Case 2026/114-B has no client"), bare("Case 2025/7 has no client")),
  same("a tractor's position", bare("Tractor left its field at 52.5201, 13.4050"), bare("Tractor left its field at 48.1, 11.58")),
  same("an order for a customer", bare("Invoice for lee.wong@shop.example could not be created"), bare("Invoice for info@farm.example could not be created")),
  same("a worker's id", bare("Agent 3b0c5d72-5a1e-4c1e-9c3e-aa00bb11cc22 is offline"), bare("Agent 90ab12cd-0000-4000-8000-1234567890ab is offline")),
  same("two sizes", bare("Cache is full: 512MB used"), bare("Cache is full: 2GB used")),
  same("two waiting times", bare("Queue wait of 1h30m exceeds the limit"), bare("Queue wait of 45m exceeds the limit")),
  same("two quoted branches", bare("Branch 'main' is protected"), bare("Branch 'release/4' is protected")),
  same("two webhooks", bare("Webhook https://hooks.example/a1 answered with an empty body"), bare("Webhook http://intern.example:8080/ci answered with an empty body")),
  same("two artefact servers that can't be found", err("Error", "getaddrinfo ENOTFOUND cache-1.ci.internal", "GetAddrInfoReqWrap.onlookup [as oncomplete] node:dns:109:26"), err("Error", "getaddrinfo ENOTFOUND cache-7.ci.internal", "GetAddrInfoReqWrap.onlookup [as oncomplete] node:dns:109:26")),
  same("a weather service on two addresses", err("Error", "connect ECONNREFUSED 172.18.0.4:8080", "TCPConnectWrap.afterConnect [as oncomplete] node:net:1607:16", "async forecast /var/farm/src/weather/client.ts:16:20"), err("Error", "connect ECONNREFUSED 172.18.0.9:8080", "TCPConnectWrap.afterConnect [as oncomplete] node:net:1607:16", "async forecast /var/farm/src/weather/client.ts:16:20")),
  same("a minified player", err("TypeError", "Cannot set properties of null (setting 'volume')", "t /var/music/build/player.90fe12ac.js:1:20911", "e /var/music/build/player.90fe12ac.js:1:33010"), err("TypeError", "Cannot set properties of null (setting 'volume')", "r /var/music/build/player.1b2c3d4e.js:1:20480", "o /var/music/build/player.1b2c3d4e.js:1:32871")),

  // Two bugs.
  different("music: licence and region file", track, err("Error", "No licence data for NO", "assertLicensed /var/music/src/licensing/check.ts:33:11", "async openStream /var/music/src/playback/stream.ts:27:5")),
  different("music: shuffling and counting", playlist, err("TypeError", "Cannot read properties of undefined (reading 'tracks')", "countTracks /var/music/src/playlists/stats.ts:8:27", "PlaylistService.summary /var/music/src/playlists/service.ts:101:12")),
  different("music: undefined and null", playlist, err("TypeError", "tracks.sort is not a function", "shuffle /var/music/src/playlists/shuffle.ts:15:12", "PlaylistService.play /var/music/src/playlists/service.ts:80:19")),
  different("airport: occupied and too small", gate, but(gate, "Gate B22 is too small for an A380", ["assign.ts:66:11", "assign.ts:72:11"])),
  different("airport: crew and fuel", flight, err("Error", "No fuel order for flight LH1832", "orderFuel /var/airport/src/fuel/order.ts:21:11", "async prepareFlight /var/airport/src/flights/prepare.ts:47:9", TICK)),
  different("airport: two lists of one flight", err("TypeError", "flights is not iterable", "arrivals /var/airport/src/boards/arrivals.ts:11:22", "renderBoard /var/airport/src/boards/render.ts:20:9"), err("TypeError", "flights is not iterable", "departures /var/airport/src/boards/departures.ts:11:22", "renderBoard /var/airport/src/boards/render.ts:24:9")),
  different("law: missing definition and a loop", contract, err("Error", "Clause Liability refers to itself", "resolveReference /var/law/src/documents/references.ts:49:13", "renderClause /var/law/src/documents/render.ts:91:20")),
  different("law: text and thumbnail", pdf, err("Error", "Command failed: pdftoppm /var/uploads/2026/11/brief-88.pdf", "genericNodeError node:internal/errors:984:15", "ChildProcess.exithandler node:child_process:422:12", "async makeThumbnail /var/law/src/import/thumbnail.ts:14:3", "async importFile /var/law/src/import/import.ts:49:5")),
  different("law: read and write a document", err("Error", "Document is locked", "openDocument /var/law/src/documents/open.ts:17:11", "async exportCase /var/law/src/cases/export.ts:30:5"), err("Error", "Document is locked", "saveDocument /var/law/src/documents/save.ts:26:11", "async editClause /var/law/src/documents/edit.ts:41:3")),
  different("farm: moisture and acidity", moisture, err("ValidationError", "Acidity 19 on field North is impossible", "parseSample /var/farm/src/soil/sample.ts:31:11", "async ingestSamples /var/farm/src/soil/ingest.ts:17:20")),
  different("farm: overcurrent and dry", pump, but(pump, "Pump did not start: no water")),
  different("farm: pump and valve", pump, err("Error", "Valve did not open: timeout", "Valve.open /var/farm/src/irrigation/valve.ts:33:13", "async runSchedule /var/farm/src/irrigation/schedule.ts:69:7")),
  different("tickets: sold and blocked", seat, err("Error", "Seat 12F is blocked for the organiser", "reserveSeat /var/tickets/src/seats/reserve.ts:39:11", "async checkout /var/tickets/src/sales/checkout.ts:62:18")),
  different("tickets: declined and expired", payment, but(payment, "Your card has expired.")),
  different("tickets: capture and refund", payment, err("StripeInvalidRequestError", "Charge has already been refunded.", "generate /var/tickets/node_modules/stripe/cjs/Error.js:10:20", "async refund /var/tickets/src/sales/refund.ts:24:20")),
  different("tickets: two unique constraints in one insert", err("error", 'duplicate key value violates unique constraint "tickets_barcode_key"', "Parser.parseErrorMessage /var/tickets/node_modules/pg-protocol/dist/parser.js:285:98", "async insertTicket /var/tickets/src/sales/store.ts:20:5"), err("error", 'duplicate key value violates unique constraint "tickets_seat_event_key"', "Parser.parseErrorMessage /var/tickets/node_modules/pg-protocol/dist/parser.js:285:98", "async insertTicket /var/tickets/src/sales/store.ts:20:5")),
  different("build: a failed step and a killed one", build, but(build, "Step compile was killed: out of memory", ["step.ts:88:13", "step.ts:94:13"])),
  different("build: not found and no access", clone, but(clone, "fatal: Authentication failed for 'https://git.example/team/app.git'")),
  different("build: clone and push", clone, err("Error", "fatal: repository 'https://git.example/team/app.git' not found", "gitError /var/ci/src/git/exec.ts:31:12", "async pushTag /var/ci/src/git/tag.ts:22:5", "async release /var/ci/src/release.ts:60:3")),
  different("one helper for money, two callers", err("TypeError", "amount.toFixed is not a function", "money /var/tickets/src/util/money.ts:5:17", "invoiceLine /var/tickets/src/invoices/line.ts:12:18"), err("TypeError", "amount.toFixed is not a function", "money /var/tickets/src/util/money.ts:5:17", "priceTag /var/tickets/src/ui/priceTag.ts:9:12")),
  different("one mapper, two callers", err("Error", "Value is not in the map", "lookup /var/airport/src/shared/lookup.ts:4:9", "airlineName /var/airport/src/boards/airline.ts:7:10"), err("Error", "Value is not in the map", "lookup /var/airport/src/shared/lookup.ts:4:9", "delayReason /var/airport/src/boards/delay.ts:13:10")),
  different("one queue, two producers", err("Error", "Message is too large", "Queue.send /var/ci/src/queue/queue.ts:27:13", "async publishLog /var/ci/src/logs/publish.ts:15:3"), err("Error", "Message is too large", "Queue.send /var/ci/src/queue/queue.ts:27:13", "async publishArtifact /var/ci/src/artifacts/publish.ts:19:3")),
  different("two handlers without a name in one file", err("TypeError", "req.body.name is undefined", "/var/farm/src/http/fields.ts:18:22", ...EXPRESS), err("TypeError", "req.body.name is undefined", "/var/farm/src/http/fields.ts:57:22", ...EXPRESS)),
  different("two handlers without a name in two files", err("TypeError", "req.body.name is undefined", "/var/farm/src/http/fields.ts:18:22", ...EXPRESS), err("TypeError", "req.body.name is undefined", "/var/farm/src/http/animals.ts:18:22", ...EXPRESS)),
  different("empty biography and picture", bare("Biography of Nina Simone is empty"), bare("Picture of Nina Simone is empty")),
  different("a pass used twice and a wrong day", bare("Boarding pass X7KQ2P was used twice"), bare("Boarding pass X7KQ2P is for another day")),
  different("offline and outdated", bare("Agent 3b0c5d72-5a1e-4c1e-9c3e-aa00bb11cc22 is offline"), bare("Agent 3b0c5d72-5a1e-4c1e-9c3e-aa00bb11cc22 is outdated")),
  different("two answers of a weather service", bare("Weather API responded with status 401"), bare("Weather API responded with status 500")),
  different("two exit codes of a tool", bare("terraform exited with code 1"), bare("terraform exited with code 137")),
  different("two alarms of a machine", bare("Milking robot alarm 17"), bare("Milking robot alarm 4")),
  different("protected and missing", bare("Branch 'main' is protected"), bare("Branch 'main' does not exist")),
  different("two reset connections", err("Error", "read ECONNRESET", "TLSWrap.onStreamRead node:internal/stream_base_commons:216:20", "async fetchLyrics /var/music/src/lyrics/client.ts:14:20"), err("Error", "read ECONNRESET", "TLSWrap.onStreamRead node:internal/stream_base_commons:216:20", "async fetchCover /var/music/src/covers/client.ts:12:20")),
  different("two refused services", err("Error", "connect ECONNREFUSED 172.18.0.4:8080", "TCPConnectWrap.afterConnect [as oncomplete] node:net:1607:16"), err("Error", "connect ECONNREFUSED 172.18.0.4:9200", "TCPConnectWrap.afterConnect [as oncomplete] node:net:1607:16")),
  different("two types from one parser", err("SyntaxError", "Unexpected end of JSON input", "JSON.parse <anonymous>", "readManifest /var/ci/src/artifacts/manifest.ts:10:20"), err("TypeError", "Cannot read properties of null (reading 'files')", "readManifest /var/ci/src/artifacts/manifest.ts:11:28")),
  different("two missing files", err("Error", "ENOENT: no such file or directory, open '/etc/ci/agent.json'", "async loadSettings /var/ci/src/settings.ts:9:15"), err("Error", "ENOENT: no such file or directory, open '/cache/index.json'", "async openCache /var/ci/src/cache/open.ts:13:15")),
];
