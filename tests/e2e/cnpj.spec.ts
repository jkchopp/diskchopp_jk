import { expect, test } from "@playwright/test";
import { collectErrors, login } from "./helpers";

/** Consulta de CNPJ no cadastro rápido de Pedidos (modo simulado: dados fictícios, sem rede). */
test.describe("Consulta de CNPJ no pedido", () => {
  test("CNPJ cadastrado → usar cliente existente com preço negociado; CNPJ novo → preenche e mostra matriz/filial", async ({ page }) => {
    const errors = collectErrors(page);
    await login(page, "comercial@jkchopp.local");
    await page.goto("/pedidos/novo");
    await page.getByRole("button", { name: "Novo cliente" }).click();
    await page.getByLabel("Pessoa").selectOption("pj");
    const doc = page.locator("#quick-document");
    const consult = page.getByRole("button", { name: "Consultar CNPJ" });

    // Incompleto/inválido: botão desabilitado (nada é consultado ao digitar).
    await doc.fill("11.222.333/0001-8");
    await expect(consult).toBeDisabled();
    await doc.fill("11222333000182");
    await expect(page.getByText("CNPJ inválido (dígito verificador)")).toBeVisible();
    await expect(consult).toBeDisabled();

    // Cadastrado (Bar do Zé): oferece o cliente existente.
    await doc.fill("11222333000181");
    await expect(doc).toHaveValue("11.222.333/0001-81");
    await consult.click();
    await expect(page.getByText("Este CNPJ já está cadastrado")).toBeVisible();
    await page.getByRole("button", { name: "Usar cliente cadastrado" }).click();
    await expect(page.locator("main")).toContainText("Bar do Zé");
    await page.getByRole("tab", { name: /Produtos/ }).click();
    await page.getByRole("button", { name: /Adicionar produto/ }).click();
    const sel = page.locator("select").first();
    const opts = await sel.locator("option").allTextContents();
    await sel.selectOption({ label: opts.find((o) => o.includes("30 L") && o.includes("Pilsen"))! });
    await expect(page.getByText("R$ 300,00").filter({ visible: true }).first()).toBeVisible(); // preço negociado preservado

    // Novo CNPJ (filial fictícia, colado em minúsculas/alfanumérico também aceito).
    await page.goto("/pedidos/novo");
    await page.getByRole("button", { name: "Novo cliente" }).click();
    await page.getByLabel("Pessoa").selectOption("pj");
    await page.locator("#quick-document").fill("11.222.333/0002-62");
    await page.getByRole("button", { name: "Consultar CNPJ" }).click();
    const summary = page.getByTestId("registry-summary");
    await expect(summary).toContainText("Filial");
    await expect(summary).toContainText("Ativa");
    await expect(summary).toContainText("Simulado");
    await expect(page.getByLabel("Razão social")).toHaveValue(/EMPRESA FICTÍCIA/);
    // Trocar o CNPJ descarta o resultado anterior.
    await page.locator("#quick-document").fill("12.abc.345/01de-35");
    await expect(page.locator("#quick-document")).toHaveValue("12.ABC.345/01DE-35");
    await expect(summary).toHaveCount(0);
    await page.getByRole("button", { name: "Consultar CNPJ" }).click();
    await expect(page.getByTestId("registry-summary")).toContainText("CNPJ 12.ABC.345/01DE-35");
    expect(errors).toEqual([]);
  });
});
