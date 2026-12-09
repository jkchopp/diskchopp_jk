import { expect, test } from "@playwright/test";
import { expectStatus, login } from "./helpers";

test("agenda → visão do entregador no celular → realização registrada", async ({ browser, page }) => {
  // Admin agenda uma recolha para hoje atribuída ao entregador (contexto desktop separado).
  const desk = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: "pt-BR", timezoneId: "America/Sao_Paulo" });
  const admin = await desk.newPage();
  await login(admin, "admin@jkchopp.local");
  await admin.goto("/agenda");
  const title = `E2E recolha ${Date.now()}`;
  const form = admin.locator("form").filter({ has: admin.locator("input[name=title]") });
  await form.locator("select[name=kind]").selectOption("pickup");
  await form.locator("input[name=title]").fill(title);
  await form.locator("select[name=assignedTo]").selectOption({ label: "Lucas Logística" });
  await form.getByRole("button", { name: "Criar tarefa" }).click();
  await expectStatus(admin, /Tarefa/);
  await desk.close();

  await login(page, "logistica@jkchopp.local");
  await expect(page).toHaveURL(/\/agenda\/motorista/);
  const card = page.locator("li, article, section").filter({ hasText: title }).last();
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: "✓ Realizada" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Registrar" }).click();
  await expect(page.locator("li, article, section").filter({ hasText: title }).last()).toContainText(/Realizada|Concluída/);
});

test("contagem de estoque no celular: campos grandes e divergência calculada", async ({ page }) => {
  await login(page, "estoque@jkchopp.local");
  await page.goto("/estoque?tab=contagens");
  const open = page.getByRole("button", { name: "Abrir contagem" });
  if (await open.count()) {
    await open.click();
  } else {
    await page.getByRole("link", { name: "Abrir" }).first().click();
  }
  await page.waitForURL(/contagens\/[0-9a-f-]{36}/);
  const first = page.locator("input[name^=qty_]").first();
  test.skip((await first.count()) === 0 || (await first.isDisabled()), "contagem não está aberta");
  const box = await first.boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(44); // alvo de toque
  await first.fill("0");
  await expect(page.locator("[aria-live=polite]").first()).not.toHaveText("—");
  await page.getByRole("button", { name: "Salvar parcial" }).click();
  await expectStatus(page, /Contagem salva/);
});
