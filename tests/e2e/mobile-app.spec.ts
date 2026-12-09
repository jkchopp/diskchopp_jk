import { expect, test, type Page } from "@playwright/test";
import { collectErrors, expectStatus, login } from "./helpers";

/** Página nunca rola na horizontal (só tabelas/abas rolam por dentro). */
async function expectNoPageOverflow(page: Page) {
  const { sw, vw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, vw: document.documentElement.clientWidth }));
  expect(sw, `largura da página ${sw} > ${vw}`).toBeLessThanOrEqual(vw);
}

test.describe("Celular: shell, menu e sessão", () => {
  test("sem rolagem horizontal em 320/360/390 nas telas principais", async ({ page }) => {
    const errors = collectErrors(page);
    await login(page, "admin@jkchopp.local");
    for (const width of [320, 360, 390]) {
      await page.setViewportSize({ width, height: 740 });
      for (const path of ["/dashboard", "/pedidos", "/pedidos/novo", "/clientes", "/estoque", "/equipamentos", "/agenda", "/financas/receber", "/configuracoes"]) {
        await page.goto(path);
        await expect(page.locator("main h1").first()).toBeVisible();
        await expectNoPageOverflow(page);
      }
    }
    expect(errors).toEqual([]);
  });

  test("menu lateral: nome, data, tema e sair; fecha ao escolher e o voltar funciona", async ({ page }) => {
    await login(page, "admin@jkchopp.local");
    await page.goto("/dashboard");
    await page.getByRole("button", { name: "Abrir menu" }).click();
    const drawer = page.getByRole("dialog", { name: "Menu principal" });
    await expect(drawer).toBeVisible();
    await expect(drawer).toContainText("Ana");
    await expect(drawer.locator("time")).toHaveText(/^\d{2}:\d{2}:\d{2}$/);
    await expect(drawer).toContainText(/de \d{4}/); // data por extenso
    await expect(drawer.getByRole("button", { name: /Ativar tema/ })).toBeVisible();
    await expect(drawer.getByRole("button", { name: "Sair" })).toBeVisible();
    await drawer.getByRole("link", { name: "Clientes" }).click();
    await expect(page).toHaveURL(/\/clientes$/);
    await expect(drawer).toBeHidden();
    await page.goBack();
    await expect(page).toHaveURL(/\/dashboard$/);
    // Esc também fecha.
    await page.getByRole("button", { name: "Abrir menu" }).click();
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
  });

  test("acesso direto sem sessão volta à mesma tela após o login; sessão expirada mostra 'Entrar novamente'", async ({ page, context }) => {
    await page.goto("/pedidos?status=confirmed");
    await expect(page).toHaveURL(/\/login\?next=%2Fpedidos%3Fstatus%3Dconfirmed/);
    await expect(page.getByText("Entre para continuar")).toBeVisible();
    await page.fill("input[name=email]", "admin@jkchopp.local");
    await page.fill("input[name=password]", process.env.E2E_PASSWORD ?? "demo12345");
    await page.click("button[type=submit]");
    await expect(page).toHaveURL(/\/pedidos\?status=confirmed$/);

    await page.goto("/clientes/novo");
    await context.clearCookies(); // sessão expira com a tela aberta
    await page.locator("input[name=name]").fill("Teste sessão expirada");
    await page.locator("form button[type=submit]").last().click();
    const alert = page.getByRole("alert").filter({ hasText: /Sessão expirada/ });
    await expect(alert).toBeVisible();
    await expect(alert.getByRole("link", { name: "Entrar novamente" })).toHaveAttribute("href", /\/login\?next=%2Fclientes%2Fnovo/);
  });
});

test("pedido completo no celular: etapas, salvar, pagamento parcial, consignação e PDF", async ({ page }) => {
  const errors = collectErrors(page);
  await login(page, "admin@jkchopp.local");
  await page.goto("/pedidos/novo");
  await expect(page.getByText("Etapa 1 de 5")).toBeVisible();
  await page.getByRole("button", { name: /Maria Eventos/ }).first().click();

  const bar = page.locator("div.sticky.bottom-0");
  await expect(bar.getByRole("button", { name: /Salvar rascunho/ })).toBeInViewport();
  await bar.getByRole("button", { name: /Avançar/ }).click();
  await expect(page.getByText("Etapa 2 de 5")).toBeVisible();

  // Produto vendido + produto consignado.
  for (const modality of ["sale", "consignment"]) {
    await page.getByRole("button", { name: /Adicionar produto/ }).click();
    const row = page.locator("[data-item-row]").last();
    const variant = row.getByLabel(/Produto e litragem/);
    const modSel = row.getByLabel(/Modalidade/);
    const opts = await variant.locator("option").allTextContents();
    await variant.selectOption({ label: opts.find((o) => o.includes("30 L") && o.includes("Pilsen"))! });
    await modSel.selectOption(modality);
  }
  await expectNoPageOverflow(page);

  // Avança até o pagamento e volta: estado preservado.
  for (const n of [3, 4, 5]) {
    await bar.getByRole("button", { name: /Avançar/ }).click();
    await expect(page.getByText(`Etapa ${n} de 5`)).toBeVisible();
  }
  await expect(bar.getByRole("button", { name: /Avançar/ })).toBeDisabled();
  await bar.getByRole("button", { name: /Voltar/ }).click();
  await bar.getByRole("button", { name: /Voltar/ }).click();
  await bar.getByRole("button", { name: /Voltar/ }).click();
  await expect(page.getByText("Etapa 2 de 5")).toBeVisible();
  await expect(page.locator("[data-item-row]")).toHaveCount(2);

  // Rotação (paisagem) não perde o pedido.
  await page.setViewportSize({ width: 915, height: 412 });
  await expect(page.locator("[data-item-row]")).toHaveCount(2);
  await page.setViewportSize({ width: 412, height: 915 });

  await bar.getByRole("button", { name: /Salvar rascunho/ }).click();
  await page.waitForURL(/\/pedidos\/[0-9a-f-]{36}$/);
  const orderUrl = page.url();

  await page.getByRole("button", { name: "Confirmar pedido" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Confirmar" }).click();
  await expect(page.locator("main")).toContainText("Confirmado");
  await page.getByRole("button", { name: "Registrar expedição" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Confirmar" }).click();
  await expect(page.locator("main")).toContainText("Expedido");

  // Pagamento parcial: valores legíveis e saldo restante.
  const pay = page.locator("form").filter({ has: page.locator("input[name=amount]") });
  await pay.locator("input[name=amount]").fill("100,00");
  await pay.getByRole("button", { name: "Registrar recebimento" }).click();
  await expectStatus(page, /registrad|Recebimento/i);
  await expect(page.locator("main")).toContainText("R$ 100,00");
  await expectNoPageOverflow(page);

  // Consignação: consumo de 1 barril.
  const cons = page.locator("form").filter({ has: page.locator("select[name=kind]") }).first();
  await cons.locator("select[name=kind]").selectOption("consume");
  await cons.locator("input[name=quantity]").fill("1");
  await cons.getByRole("button", { name: "Registrar" }).click();
  await expect(page.locator("main")).toContainText("Consumido 1");

  // PDF: A4, laranja econômico × P&B, 2 vias por padrão.
  await page.getByRole("button", { name: "PDF" }).click();
  const dlg = page.getByRole("dialog", { name: "PDF do pedido (A4)" });
  await expect(dlg.getByRole("button", { name: "2 vias (JK + cliente)" })).toHaveAttribute("aria-pressed", "true");
  await expect(dlg.getByRole("link", { name: "Abrir / imprimir" })).toHaveAttribute("href", /cor=laranja&vias=2/);
  await dlg.getByRole("button", { name: "Preto e branco" }).click();
  await expect(dlg.getByRole("link", { name: "Baixar PDF" })).toHaveAttribute("href", /cor=pb&vias=2/);
  const pdf = await page.request.get(`${orderUrl}/pdf?cor=pb&vias=2`);
  expect(pdf.status()).toBe(200);
  expect(pdf.headers()["content-type"]).toBe("application/pdf");
  expect(pdf.headers()["cache-control"]).toContain("no-store");
  expect(errors).toEqual([]);
});

test.describe("Instalar aplicativo", () => {
  test.use({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1" });

  test("iPhone: menu mostra instruções Compartilhar → Adicionar à Tela de Início", async ({ page }) => {
    await login(page, "admin@jkchopp.local");
    const manifest = await page.request.get("/manifest.webmanifest");
    expect(manifest.status()).toBe(200);
    const m = await manifest.json();
    expect(m).toMatchObject({ id: "/?app=diskchopp", short_name: "DISK CHOPP", start_url: "/", scope: "/", display: "standalone", lang: "pt-BR" });
    expect(m.icons.some((i: { purpose: string }) => i.purpose === "maskable")).toBe(true);
    await page.getByRole("button", { name: "Abrir menu" }).click();
    const drawer = page.getByRole("dialog", { name: "Menu principal" });
    await drawer.getByRole("button", { name: "Instalar aplicativo" }).click();
    await expect(drawer).toContainText("Compartilhar");
    await expect(drawer).toContainText("Adicionar à Tela de Início");
  });
});
