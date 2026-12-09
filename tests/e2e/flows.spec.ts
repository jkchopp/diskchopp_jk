import { expect, test } from "@playwright/test";
import { collectErrors, expectStatus, login } from "./helpers";

test.describe("Shell e preferências", () => {
  test("cabeçalho com relógio hh:mm:ss, usuário e tema salvo por usuário", async ({ page }) => {
    const errors = collectErrors(page);
    await login(page, "admin@jkchopp.local");
    await expect(page.locator("header time").filter({ visible: true })).toHaveText(/^\d{2}:\d{2}:\d{2}$/);
    const t1 = await page.locator("header time").filter({ visible: true }).textContent();
    await page.waitForTimeout(1200);
    expect(await page.locator("header time").filter({ visible: true }).textContent()).not.toBe(t1);
    const html = page.locator("html");
    const wasDark = ((await html.getAttribute("class")) ?? "").includes("dark");
    const toggle = page.getByRole("button", { name: /Ativar tema/ });
    await toggle.click();
    await expect.poll(async () => ((await html.getAttribute("class")) ?? "").includes("dark")).toBe(!wasDark);
    await expect(page.getByRole("button", { name: wasDark ? "Ativar tema escuro" : "Ativar tema claro" })).toBeEnabled(); // salvo no servidor
    await page.reload();
    await expect.poll(async () => ((await html.getAttribute("class")) ?? "").includes("dark")).toBe(!wasDark);
    await page.getByRole("button", { name: /Ativar tema/ }).click(); // restaura
    await expect(page.getByRole("button", { name: wasDark ? "Ativar tema claro" : "Ativar tema escuro" })).toBeEnabled();
    expect(errors).toEqual([]);
  });
});

test.describe("Fluxo vertical", () => {
  test("cliente → preço negociado → pedido → confirmação → expedição → PDF protegido", async ({ page }) => {
    const errors = collectErrors(page);
    await login(page, "admin@jkchopp.local");
    await page.goto("/pedidos/novo");
    await page.getByRole("button", { name: /Bar do Zé/ }).first().click();
    await page.getByRole("tab", { name: /Produtos/ }).click();
    await page.getByRole("button", { name: /Adicionar produto/ }).click();
    const sel = page.locator("select").first();
    const opts = await sel.locator("option").allTextContents();
    await sel.selectOption({ label: opts.find((o) => o.includes("30 L") && o.includes("Pilsen"))! });
    // Prioridade: exceção da litragem do cliente (R$ 10,0000/L × 30 L = R$ 300,00).
    await expect(page.getByText("R$ 300,00").filter({ visible: true }).first()).toBeVisible();
    await page.getByRole("button", { name: /Salvar rascunho/ }).click();
    await page.waitForURL(/\/pedidos\/[0-9a-f-]{36}$/);
    const orderUrl = page.url();
    await page.getByRole("button", { name: "Confirmar pedido" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Confirmar" }).click();
    await expect(page.locator("main")).toContainText("Confirmado");
    await page.getByRole("button", { name: "Registrar expedição" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Confirmar" }).click();
    await expect(page.locator("main")).toContainText("Expedido");
    const pdf = await page.request.get(`${orderUrl}/pdf`);
    expect(pdf.status()).toBe(200);
    expect(pdf.headers()["content-type"]).toBe("application/pdf");
    expect(pdf.headers()["cache-control"]).toContain("no-store");
    expect(errors).toEqual([]);
  });
});

test.describe("Permissões", () => {
  test("logística: menu restrito, rotas bloqueadas e exportação negada", async ({ page }) => {
    await login(page, "logistica@jkchopp.local");
    await expect(page).toHaveURL(/\/agenda\/motorista/);
    const nav = page.getByRole("navigation").first();
    await expect(nav.getByRole("link", { name: "Finanças" })).toHaveCount(0);
    await expect(nav.getByRole("link", { name: "Configurações" })).toHaveCount(0);
    await page.goto("/financas");
    await expect(page).toHaveURL(/sem-permissao/);
    const exp = await page.request.get("/relatorios/export/receber?format=csv");
    expect(exp.status()).toBe(403);
  });

  test("estoque não vê custo nem valor patrimonial", async ({ page }) => {
    await login(page, "estoque@jkchopp.local");
    await page.goto("/produtos");
    await expect(page.locator("thead").first()).not.toContainText("Custo");
    await page.goto("/relatorios?r=equipamentos");
    await expect(page.locator("thead")).not.toContainText("Valor patrimonial");
  });
});

test.describe("Finanças", () => {
  test("transferência entre contas e exportação CSV protegida", async ({ page }) => {
    await login(page, "financeiro@jkchopp.local");
    await page.goto("/financas");
    const f = page.locator("form").filter({ has: page.locator("select[name=fromAccountId]") });
    await f.locator("select[name=fromAccountId]").selectOption({ index: 1 });
    await f.locator("select[name=toAccountId]").selectOption({ index: 2 });
    await f.locator("input[name=amount]").fill("10,00");
    await f.getByRole("button", { name: "Transferir" }).click();
    await expectStatus(page, /Transferência registrada/);
    const csv = await page.request.get("/relatorios/export/recebimentos?format=csv");
    expect(csv.status()).toBe(200);
    expect(csv.headers()["content-type"]).toContain("text/csv");
    expect((await csv.text()).split("\r\n")[0]).toContain("Data;Cliente;Pedido");
  });
});
