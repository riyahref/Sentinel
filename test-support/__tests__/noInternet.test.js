const http = require("http");
const dns = require("dns");
require("../noInternet");

it.each(["https://api.groq.com/openai/v1/models", "https://hooks.slack.com/services/x", "http://8.8.8.8/", "http://[2606:4700::1111]/"])("fetch can't reach %s", async (url) => {
  const error = await fetch(url).then(() => null, (failure) => failure);
  expect(String(error?.cause?.message ?? error?.message)).toContain("tried to reach the internet");
});

it("plain requests and lookups fail too", async () => {
  await expect(new Promise((resolve, reject) => http.get("http://example.com/", resolve).on("error", reject))).rejects.toThrow("tried to reach the internet");
  await expect(dns.promises.lookup("example.com")).rejects.toThrow("tried to reach the internet");
});

it("local servers still answer", async () => {
  const server = http.createServer((_req, res) => res.end("ok"));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  expect(await (await fetch(`http://127.0.0.1:${server.address().port}`)).text()).toBe("ok");
  await new Promise((resolve) => server.close(resolve));
});
