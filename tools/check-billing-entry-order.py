"""Signed-in, read-only regression: Enter-added items stay below entry, oldest first.

Run after `lovable auth-session --json --self`; no document or product is saved.
Screenshots are kept outside the project in /tmp/browser/billing-entry-order.
"""
import asyncio
from pathlib import Path
from playwright.async_api import async_playwright
from lovable_playwright_defaults import signed_in_context

OUT = Path("/tmp/browser/billing-entry-order")


async def check(page, mode, width):
    sale = mode in ("Invoice", "Estimate")
    await page.goto("http://localhost:8080/pos" if sale else "http://localhost:8080/purchases", wait_until="domcontentloaded")
    search = page.get_by_role("combobox", name="Search or scan item") if sale else page.get_by_role("textbox", name="Search product", exact=True)
    await search.wait_for(timeout=60000)
    try:
        await page.wait_for_load_state("networkidle", timeout=10000)
    except Exception:
        pass  # Background sync may keep connections open; the entry control is ready.
    if mode == "Estimate":
        await page.get_by_role("button", name="Estimate", exact=True).click()
    elif mode == "Order":
        await page.get_by_label("Document type").get_by_role("tab", name="Order", exact=True).click()
    await search.fill("a")
    options = page.get_by_role("listbox").get_by_role("option")
    await options.first.wait_for(timeout=30000)
    await options.nth(2).wait_for(timeout=30000)
    if sale:
        names = await options.locator("span.font-semibold").all_text_contents()
    else:
        names = [(await option.inner_text()).split(" · stock")[0].strip() for option in await options.all()]
    names = list(dict.fromkeys(names))[:3]
    assert len(names) == 3, "Need three existing items to verify insertion order"
    rows = page.locator(".mrow-sale") if sale else page.locator("div.mgrid").filter(has=page.get_by_role("button", name="Remove", exact=True))
    for index, name in enumerate(names):
        await search.fill(name)
        await options.first.wait_for()
        await search.press("Enter")
        await search.press("Enter")
        await page.wait_for_function("n => document.querySelectorAll('.mrow-sale').length === n", arg=index + 1) if sale else await rows.nth(index).wait_for()
        assert await rows.count() == index + 1
        actual = await rows.locator("p[title]").evaluate_all("els => els.map(e => e.title)") if sale else await rows.locator(":scope > span:nth-child(2)").all_text_contents()
        assert actual == names[:index + 1], "First-added item must stay first, each next item below it"
    first_top = (await rows.first.bounding_box())["y"]
    await search.fill("a")
    await options.first.wait_for()
    assert abs((await rows.first.bounding_box())["y"] - first_top) < 2, "Suggestions must not push the first item down"
    entry = page.locator(".entry-bar").first
    await search.press("Escape") if sale else await search.fill("")
    assert (await rows.first.bounding_box())["y"] >= (await entry.bounding_box())["y"] + (await entry.bounding_box())["height"] - 2
    await entry.evaluate("el => el.scrollIntoView({block: 'start'})")
    await page.screenshot(path=str(OUT / f"{mode.lower()}-{width}.png"))
    print(f"{mode}, {width}px: three Enter-added items retain insertion order directly below search; suggestions do not shift rows")


async def main():
    OUT.mkdir(parents=True, exist_ok=True)
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(headless=True)
        for width, height in [(1280, 1800), (440, 807)]:
            context = await signed_in_context(browser, viewport={"width": width, "height": height})
            errors = []
            for mode in ["Invoice", "Estimate", "Purchase", "Order"]:
                page = await context.new_page()
                page.on("pageerror", lambda error: errors.append(str(error)))
                await check(page, mode, width)
                await page.close()
            assert not errors, errors
            await context.close()
        await browser.close()


if __name__ == "__main__":
    asyncio.run(main())