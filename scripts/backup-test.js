"use strict";

/**
 * Backs up an installation on a throwaway server, destroys it with its volumes, and restores it into an
 * empty one. Keys are made for the test, and the "remote" is a folder. Needs the images of npm run test:stack.
 *
 *   node scripts/backup-test.js [--keep]
 */

const assert = require("assert/strict");
const { withTestServer, step } = require("./lib/testServer");

withTestServer("backup", [], async (server) => {
  const version = server.release("first");
  const tool = (command) => `docker run --rm -i --user 0 -v /srv:/srv sentinel-stack/backup:test ${command}`;
  server.run(`mkdir -p /srv/keys /srv/remote && ${tool("age-keygen -o /srv/keys/good")} && ${tool("age-keygen -o /srv/keys/other")}`);
  const recipient = server.run(tool("age-keygen -y /srv/keys/good"));

  server.install();
  const deploy = () => {
    const result = server.deploy(version);
    assert.equal(result.status, 0, result.output);
  };
  const databases = () => server.sql("SELECT datname FROM pg_database WHERE NOT datistemplate ORDER BY 1").split("\n");
  const names = () => server.sql("SELECT name FROM services ORDER BY 1");
  const restore = (file, { key = "good", options = "" } = {}) =>
    server.try(`CURL_CA_BUNDLE=/etc/sentinel/tls/live/sentinel.test/fullchain.pem deploy/restore.sh ${options} ${file} < /srv/keys/${key}`);
  deploy();

  step("a backup without settings, key or storage fails loudly");
  assert.match(server.try("deploy/backup.sh").output, /\.env\.backup is missing/);
  for (const [settings, message] of [
    ["BACKUP_REMOTE=/srv/remote", /Set BACKUP_AGE_RECIPIENT/],
    [`BACKUP_AGE_RECIPIENT=${recipient}\nBACKUP_REMOTE=/srv/nowhere`, /does not exist/],
    [`BACKUP_AGE_RECIPIENT=${recipient}\nBACKUP_REMOTE=missing:bucket`, /didn't find section|failed/i],
    ["BACKUP_AGE_RECIPIENT=age1wrong\nBACKUP_REMOTE=/srv/remote", /malformed recipient/],
  ]) {
    server.run("umask 077 && cat > .env.backup", `${settings}\n`);
    const failed = server.try("deploy/backup.sh");
    assert.notEqual(failed.status, 0, settings);
    assert.match(failed.output, message);
  }
  assert.equal(server.run("find /srv/remote -type f"), "");

  step("an encrypted backup is made while checks keep arriving");
  const token = server.signIn();
  for (let n = 1; n <= 5; n++) {
    const created = server.call("POST", "/v1/services", {
      token,
      body: { name: `Service ${n}`, url: "http://not-registered.invalid/", checkIntervalSeconds: 5 },
    });
    assert.equal(created.status, 201);
  }
  server.sql(`INSERT INTO checks (service_id, checked_at, latency_ms, success)
    SELECT id, now() - n * interval '30 seconds' - interval '1 hour', 5, true FROM services, generate_series(1, 20000) n;
    INSERT INTO error_events (service_id, message, occurred_at) SELECT id, 'Kaputt: ü " \\ ''', now() FROM services;`);
  server.run(`umask 077 && cat > .env.backup`, `BACKUP_AGE_RECIPIENT=${recipient}\nBACKUP_REMOTE=/srv/remote\n`);
  const made = server.try("deploy/backup.sh");
  assert.equal(made.status, 0, made.output);
  const backup = server.run("ls /srv/remote/daily/*.tar.age");
  assert.equal(server.run(`head -c 21 ${backup}`), "age-encryption.org/v1");
  assert.equal(server.try(`grep -aq -e PGDMP -e Kaputt ${backup}`).status, 1, "the backup holds plain text");
  // The worker's self-alert about overdue backups depends on it.
  assert.equal(
    server.sql("SELECT target_id FROM audit_log WHERE action = 'backup.completed' AND at > now() - interval '5 minutes'").trim(),
    backup.trim().split("/").pop()
  );
  const before = server.sql("SELECT md5(string_agg(s::text, ',' ORDER BY id)) FROM services s");
  const hash = server.sql("SELECT password_hash FROM users");
  assert.doesNotMatch(server.run("docker inspect -f '{{json .Config.Env}}' $(docker ps -q)"), /BACKUP_|RCLONE_/);

  step("a check of the backup leaves the running installation alone");
  const checked = restore(backup, { options: "--check" });
  assert.equal(checked.status, 0, checked.output);
  assert.match(checked.output, /the backup is good/);
  assert.deepEqual(databases(), ["postgres", "sentinel"]);

  step("the server is lost and set up again");
  server.compose("down -v");
  deploy();
  assert.equal(names(), "");

  step("a wrong key, a damaged file and wrong counts are refused without a change");
  server.run(`head -c 200000 ${backup} > /srv/cut.tar.age`);
  server.run(tool(`sh -c 'cd /tmp && age -d -i /srv/keys/good ${backup} | tar x && sed -i "s/^checks|.*/checks|1/" counts && tar c database.dump counts | age -r ${recipient} -o /srv/counts.tar.age'`));
  for (const [file, options, message] of [
    [backup, { key: "other" }, /no identity matched/],
    ["/srv/cut.tar.age", {}, /could not be restored/],
    ["/srv/counts.tar.age", {}, /row counts differ/],
  ]) {
    const refused = restore(file, options);
    assert.notEqual(refused.status, 0);
    assert.match(refused.output, message);
    assert.deepEqual(databases(), ["postgres", "sentinel"]);
  }

  step("the backup is restored into the empty installation");
  const lostToken = server.signIn();
  assert.equal(server.call("GET", "/v1/auth/me", { token: lostToken }).status, 200);
  const started = Date.now();
  const restored = restore(backup);
  assert.equal(restored.status, 0, restored.output);
  console.log(`  restored after ${Math.round((Date.now() - started) / 1000)}s`);
  assert.match(restored.output, /all \d+ tables have the same number of rows/);
  assert.equal(server.sql("SELECT count(*) FROM sessions"), "0");
  assert.equal(server.sql("SELECT md5(string_agg(s::text, ',' ORDER BY id)) FROM services s"), before);
  assert.equal(server.sql("SELECT password_hash FROM users"), hash);
  assert.ok(Number(server.sql("SELECT count(*) FROM checks")) >= 100_000);
  assert.equal(server.sql(`SELECT DISTINCT message FROM error_events`), `Kaputt: ü " \\ '`);
  const list = server.call("GET", "/v1/services", { token: server.signIn() });
  assert.equal(list.body.length, 5);
  assert.equal(databases().length, 3);
  assert.match(databases().join(), /sentinel_before_restore_\d+/);

  step("a dump made by deploy.sh can be restored too");
  deploy();
  server.sql("DELETE FROM services WHERE name <> 'Service 1'");
  const dump = server.run("ls -t backups/*.dump | head -1");
  const again = restore(dump);
  assert.equal(again.status, 0, again.output);
  assert.equal(names().split("\n").length, 5);

  step("when Sentinel can't start on a restored database, the current one is used again");
  const setChecksum = (value) => `UPDATE schema_migrations SET checksum = ${value} WHERE name LIKE '007%'`;
  const kept = databases();
  const checksum = server.sql("SELECT checksum FROM schema_migrations WHERE name LIKE '007%'");
  server.sql(setChecksum("'changed'"));
  server.run("docker exec sentinel-postgres-1 pg_dump -U postgres -Fc sentinel > /srv/unusable.dump");
  server.sql(`${setChecksum(`'${checksum}'`)}; DELETE FROM services WHERE name <> 'Service 2'`);
  const unusable = restore("/srv/unusable.dump");
  assert.notEqual(unusable.status, 0);
  assert.match(unusable.output, /the current database is in use again/);
  assert.equal(names(), "Service 2");
  assert.deepEqual(databases(), kept);
  server.signIn();
  console.log("Backup test passed.");
}).catch((error) => {
  console.error(error);
  process.exit(1);
});
