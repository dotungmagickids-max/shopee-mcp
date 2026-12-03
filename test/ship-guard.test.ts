/** Chặn chuẩn bị hàng Shopee khi đơn Pancake chưa "Đã xác nhận". Mã đơn, mã kiện đều là mã giả. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkOne, guardShip, logRows, matchPancakeOrder, shipTargets, writeShipLog, type ShipGuardDeps } from "../src/lib/ship-guard";

const SN_OK = "991201AAAA0001";
const SN_CHO = "991201AAAA0002";
const SN_MOI = "991201AAAA0003";

const don = (id: string, status: number) => ({ id, system_id: 900000 + status, status, order_sources_name: "Shopee" });

/** Pancake giả: trả mọi đơn có mã chứa chuỗi tìm (Pancake tìm gần đúng). */
function fakePancake(orders: any[], calls: string[] = []): ShipGuardDeps["searchPancake"] {
  return async (sn) => {
    calls.push(sn);
    return orders.filter((o) => String(o.id).includes(sn.slice(0, 10)));
  };
}
const ORDERS = [don(SN_OK, 1), don(SN_CHO, 11), don(SN_MOI, 0)];

describe("ship-guard: một đơn", () => {
  it("cho qua khi Pancake ở Đã xác nhận (1)", async () => {
    const g = await guardShip("logistics.ship_order", { order_sn: SN_OK }, { searchPancake: fakePancake(ORDERS) });
    assert.equal(g.allowed, true);
    assert.equal(g.message, "");
    assert.deepEqual(g.checks.map((c) => [c.order_sn, c.pancake_status, c.pancake_status_name, c.ok]), [[SN_OK, 1, "Đã xác nhận", true]]);
  });

  it("từ chối khi Pancake ở Chờ hàng (11), báo mã đơn, trạng thái và luật", async () => {
    const g = await guardShip("logistics.ship_order", { order_sn: SN_CHO }, { searchPancake: fakePancake(ORDERS) });
    assert.equal(g.allowed, false);
    assert.match(g.message, new RegExp(SN_CHO));
    assert.match(g.message, /11 \(Chờ hàng\)/);
    assert.match(g.message, /chỉ chuẩn bị đơn khi Pancake ở Đã xác nhận/);
    assert.match(g.message, /KHÔNG gọi Shopee/);
  });

  it("từ chối khi Pancake ở Mới (0)", async () => {
    const g = await guardShip("logistics.ship_order", { order_sn: SN_MOI }, { searchPancake: fakePancake(ORDERS) });
    assert.equal(g.allowed, false);
    assert.match(g.message, /0 \(Mới\)/);
  });

  it("từ chối khi tra Pancake lỗi (fail closed), có lý do", async () => {
    const g = await guardShip("logistics.ship_order", { order_sn: SN_OK }, {
      searchPancake: async () => {
        throw new Error("Pancake POS HTTP 503");
      },
    });
    assert.equal(g.allowed, false);
    assert.match(g.message, /không tra được Pancake \(Pancake POS HTTP 503\)/);
    assert.equal(g.checks[0].pancake_status, null);
  });

  it("từ chối khi không thấy đơn, khi chỉ khớp gần đúng, khi thiếu order_sn", async () => {
    const g = await guardShip("logistics.ship_order", { order_sn: "991201AAAA0009" }, { searchPancake: fakePancake(ORDERS) });
    assert.equal(g.allowed, false);
    assert.match(g.message, /không thấy đơn trên Pancake/);
    assert.equal((await guardShip("logistics.ship_order", {}, { searchPancake: fakePancake(ORDERS) })).allowed, false);
  });

  it("đơn Pancake thiếu trạng thái hoặc trùng mã thì từ chối", async () => {
    assert.equal((await checkOne(SN_OK, { searchPancake: async () => [{ id: SN_OK }] })).ok, false);
    assert.equal((await checkOne(SN_OK, { searchPancake: async () => [don(SN_OK, 1), don(SN_OK, 1)] })).ok, false);
  });
});

describe("ship-guard: nhiều đơn", () => {
  it("batch_ship_order: một đơn sai là từ chối cả lệnh, liệt kê đúng đơn sai", async () => {
    const calls: string[] = [];
    const g = await guardShip(
      "logistics.batch_ship_order",
      { order_list: [{ order_sn: SN_OK }, { order_sn: SN_CHO }, { order_sn: SN_OK }] },
      { searchPancake: fakePancake(ORDERS, calls) }
    );
    assert.equal(g.allowed, false);
    assert.equal(g.checks.length, 3);
    assert.match(g.message, /Đơn không đạt \(1\/3\)/);
    assert.match(g.message, new RegExp(`${SN_CHO}: trạng thái Pancake: 11 \\(Chờ hàng\\)`));
    assert.doesNotMatch(g.message, new RegExp(`- ${SN_OK}`));
    assert.match(g.message, /từ chối cả lệnh/);
    assert.deepEqual(calls, [SN_OK, SN_CHO], "mỗi mã chỉ tra Pancake một lần");
  });

  it("batch_ship_order: mọi đơn Đã xác nhận thì cho qua", async () => {
    const g = await guardShip("logistics.batch_ship_order", { order_list: [{ order_sn: SN_OK }] }, { searchPancake: fakePancake(ORDERS) });
    assert.equal(g.allowed, true);
  });

  it("mass_ship_order: đổi kiện ra order_sn rồi kiểm; kiện không ra đơn hoặc tra kiện lỗi thì từ chối", async () => {
    const deps = (m: Record<string, string>): ShipGuardDeps => ({
      searchPancake: fakePancake(ORDERS),
      packagesToOrders: async () => new Map(Object.entries(m)),
    });
    const ok = await guardShip("logistics.mass_ship_order", { package_list: [{ package_number: "PK-1" }] }, deps({ "PK-1": SN_OK }));
    assert.equal(ok.allowed, true);
    const bad = await guardShip("logistics.mass_ship_order", { package_list: [{ package_number: "PK-1" }, { package_number: "PK-2" }] }, deps({ "PK-1": SN_OK, "PK-2": SN_MOI }));
    assert.equal(bad.allowed, false);
    assert.match(bad.message, /kiện PK-2/);
    const lost = await guardShip("logistics.mass_ship_order", { package_list: [{ package_number: "PK-3" }] }, deps({}));
    assert.equal(lost.allowed, false);
    const err = await guardShip("logistics.mass_ship_order", { package_list: [{ package_number: "PK-1" }] }, {
      searchPancake: fakePancake(ORDERS),
      packagesToOrders: async () => {
        throw new Error("Shopee lỗi");
      },
    });
    assert.equal(err.allowed, false);
    assert.match(err.message, /không tra được order_sn của kiện/);
  });

  it("tham số sai thì từ chối", () => {
    assert.ok("error" in shipTargets("logistics.batch_ship_order", { order_list: [] }));
    assert.ok("error" in shipTargets("logistics.batch_ship_order", { order_list: [{}] }));
    assert.ok("error" in shipTargets("logistics.mass_ship_order", {}));
  });
});

describe("ship-guard: khớp đơn và nhật ký", () => {
  it("chỉ khớp nguyên mã đơn (id Pancake = order_sn Shopee), không phân biệt hoa thường", () => {
    assert.ok("order" in matchPancakeOrder([don(SN_OK, 1)], SN_OK.toLowerCase()));
    assert.ok("error" in matchPancakeOrder([don(`${SN_OK}X`, 1)], SN_OK));
  });

  it("mỗi đơn một dòng nhật ký; lỗi ghi nhật ký không ném ra ngoài", async () => {
    const g = await guardShip("logistics.batch_ship_order", { order_list: [{ order_sn: SN_OK }, { order_sn: SN_CHO }] }, { searchPancake: fakePancake(ORDERS) });
    const rows = logRows("logistics.batch_ship_order", 111, g.checks, "refused", { apiKeyId: "k-test", client: "test-client@1" });
    assert.deepEqual(rows.map((r) => [r.order_sn, r.pancake_status, r.result, r.client]), [
      [SN_OK, 1, "refused", "test-client@1"],
      [SN_CHO, 11, "refused", "test-client@1"],
    ]);
    const warn = console.warn;
    console.warn = () => {};
    try {
      await writeShipLog(rows, async () => {
        throw new Error("relation ship_order_log does not exist");
      });
      await writeShipLog(rows, async () => ({ error: { message: "lỗi" } }));
    } finally {
      console.warn = warn;
    }
  });
});
