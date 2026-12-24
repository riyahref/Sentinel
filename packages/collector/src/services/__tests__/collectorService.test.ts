import { checkResultSchema } from "@sentinel/shared";
import { setUpCollector, until } from "./testTarget";

const test = setUpCollector();

it("checks a stored service and publishes a valid result", async () => {
  test.handler = (_req, res) => res.writeHead(204).end();
  const [id] = await test.addServices([`${test.base}/`]);
  await test.pool.query("UPDATE services SET expected_status_code = 204");
  test.start();
  await until("the result", async () => (await test.results()).length === 1);
  const result = checkResultSchema.parse((await test.results())[0]);
  expect(result).toMatchObject({ serviceId: id, statusCode: 204, success: true, errorCode: null });
});
