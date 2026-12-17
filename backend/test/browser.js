const { chromium } = require("playwright-core");
const { resolve } = require("node:path");
const { createRequire } = require("node:module");
const assert = require("node:assert/strict");

module.exports = async function browserCheck(api, users) {
    const frontend = createRequire(resolve(__dirname, "../../frontend/package.json"));
    const { preview } = frontend("vite");
    const vite = await preview({
        root: resolve(__dirname, "../../frontend"),
        preview: { host: "127.0.0.1", port: 4183, proxy: { "/api": api } },
    });
    let browser;
    try {
        browser = await chromium.launch({ channel: "msedge", headless: true });
        const errors = [];
        const click = (page, name) => page.getByRole("button", { name, exact: true }).click();
        async function checkCloudMotion(page, selector) {
            await page.locator(selector).waitFor();
            // Sample sky away from the timer, widgets and rotating quote.
            const capture = () => page.screenshot({ clip: { x: 730, y: 180, width: 350, height: 250 } });
            const first = await capture();
            await page.waitForTimeout(1500);
            assert.ok(!first.equals(await capture()), "Clouds should move in " + selector);
        }
        async function checkShine(control) {
            await control.hover();
            await control.page().waitForFunction(el =>
                el.hasAttribute("data-shining") &&
                getComputedStyle(el, "::after").backgroundImage.includes("radial-gradient") &&
                parseFloat(el.style.getPropertyValue("--glint")) > 10 &&
                parseFloat(el.style.getPropertyValue("--glint")) < 85 &&
                parseFloat(getComputedStyle(el, "::after").opacity) > 0.5,
                await control.elementHandle(), { timeout: 2500 });
            await control.page().waitForFunction(el => !el.hasAttribute("data-shining"),
                await control.elementHandle(), { timeout: 2500 });
            assert.ok(await control.evaluate(el => el.matches(":hover") &&
                getComputedStyle(el, "::before").backgroundImage === "none" &&
                getComputedStyle(el, "::after").backgroundImage === "none"));
        }
        const pages = [];
        for (const user of users) {
            const page = await browser.newPage();
            page.setDefaultTimeout(12000);
            page.on("pageerror", error => errors.push(error.message));
            await page.goto(vite.resolvedUrls.local[0] + "#solo-room");
            await page.locator("[name=email]").fill(user.email);
            await page.locator("[name=password]").fill(user.password);
            await page.locator(".sr-form button").click();
            await page.locator(".ws-clouds canvas").waitFor();
            if (!pages.length) {
                await checkShine(page.getByRole("button", { name: "Solo Study", exact: true }));
                await checkShine(page.locator("#widget-timer button[title=Minimize]"));
                await checkShine(page.getByRole("button", { name: "Short break", exact: true }));
                await checkShine(page.getByRole("button", { name: "Backgrounds", exact: true }));
            }
            await click(page, "Group Rooms");
            pages.push(page);
        }
        const [owner, member] = pages;
        await owner.getByLabel("Room name").fill("Weekly group");
        await click(owner, "Create room");
        await click(owner, "Room details");
        await owner.getByLabel("Room background").selectOption("city");
        await owner.getByLabel("Suggested sound").selectOption("rain");
        await owner.getByRole("checkbox", { name: "Goals" }).check();
        await click(owner, "Save room setup");
        await owner.getByText("Room setup saved.").waitFor();
        await owner.getByLabel("Account UUID").fill(users[1].id);
        await click(owner, "Add member");
        await owner.getByText(users[1].id).waitFor();
        await click(owner, "Return to desk");
        await click(member, "Refresh");
        await member.emulateMedia({ colorScheme: "dark" });
        const open = member.getByRole("button", { name: "Open Weekly group" });
        await checkShine(open);
        await open.hover({ position: { x: 8, y: 10 } });
        assert.equal(await open.getAttribute("data-shining"), null);
        await member.mouse.move(0, 0);
        await member.emulateMedia({ reducedMotion: "reduce" });
        await checkShine(open);
        await member.emulateMedia({ reducedMotion: "no-preference" });
        await open.click();
        await member.getByText("The owner controls this timer.").waitFor();
        await member.locator('#widget-goals:visible').waitFor();
        await member.locator('button[aria-controls="widget-timer"]').click();
        await click(member, "Study statistics");
        const panels = await member.locator(".group-tools .ws-widget:visible").evaluateAll(nodes =>
            nodes.map(node => node.getBoundingClientRect().toJSON()));
        assert.equal(panels.length, 3);
        assert.ok(panels.every((rect, i) => i === 0 || rect.top >= panels[i - 1].bottom));
        await click(member, "Study statistics");
        await member.locator('button[aria-controls="widget-timer"]').click();
        await member.locator('.ws-background img.visible[src$="city.jpg"]').first().waitFor();
        assert.equal(await member.locator(".ws-clouds").count(), 0);
        assert.equal(await member.locator(".ws-widget .shared-clock").count(), 0);
        await click(member, "Play Rain");
        await click(member, "Pause mix");
        await click(member, "Close customization");
        await click(member, "Room details");
        assert.equal(await member.getByText("Save room setup").count(), 0);
        await click(member, "Return to desk");
        await click(owner, "Start");
        await member.getByText("Studying together").waitFor();
        await click(owner, "Pause");
        await member.getByText("Paused").waitFor();
        await click(owner, "Room details");
        await owner.getByText("Edit weekly schedule").click();
        await owner.getByLabel("Mon", { exact: true }).check();
        await click(owner, "Save schedule");
        await owner.getByText("Schedule saved.").waitFor();
        await member.reload();
        await member.locator(".shared-clock").getByText(/Next meeting in your time/).waitFor();
        await member.setViewportSize({ width: 390, height: 844 });
        await member.getByText("Paused").waitFor();
        assert.ok(await member.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await click(owner, "Study Goals");
        await owner.getByLabel("New task").fill("Practice");
        await owner.locator("[name=subject]").fill("Biology");
        await click(owner, "Add task");
        await owner.getByLabel("Current focus goal").selectOption({ label: "Practice" });
        await click(owner, "Room desk");
        await owner.locator(".shared-clock").waitFor();
        await click(owner, "Back to rooms");
        await click(owner, "Solo Study");
        const clouds = owner.locator(".ws-clouds canvas");
        await clouds.waitFor();
        await click(owner, "Backgrounds");
        await checkShine(owner.getByRole("button", { name: "Forest Workspace" }));
        await click(owner, "Forest Workspace");
        await owner.locator('.ws-background img.visible[src$="cozy.jpg"]').waitFor();
        assert.equal(await clouds.count(), 0);
        await click(owner, "Reset background");
        await clouds.waitFor();
        await click(owner, "Close customization");
        await click(owner, "Workspace settings");
        const reduce = owner.getByRole("checkbox", { name: /Reduce motion/ });
        await reduce.check();
        await click(owner, "Close customization");
        await checkCloudMotion(owner, ".ws-clouds canvas");
        await click(owner, "Workspace settings");
        await reduce.uncheck();
        await click(owner, "Close customization");
        await owner.emulateMedia({ reducedMotion: "reduce" });
        await clouds.waitFor({ state: "detached" });
        await owner.emulateMedia({ reducedMotion: "no-preference" });
        await clouds.waitFor();
        console.log("Solo Clouds default, gallery, reset and reduced motion passed");
        const quote = owner.locator("#widget-quote");
        await quote.waitFor();
        for (const width of [1280, 998, 390]) {
            await owner.setViewportSize({ width, height: 850 });
            const bounds = await quote.boundingBox();
            const timer = await owner.locator("#widget-timer").boundingBox();
            assert.ok(bounds.y >= timer.y + timer.height && bounds.y + bounds.height <= 850);
            assert.ok(await quote.evaluate(el => !el.closest(".ws-widget") &&
                getComputedStyle(el).backgroundColor === "rgba(0, 0, 0, 0)"));
        }
        await owner.setViewportSize({ width: 1280, height: 850 });
        await click(owner, "Motivational quote");
        await quote.waitFor({ state: "hidden" });
        await click(owner, "Motivational quote");
        await quote.waitFor();
        const active = quote.locator('[aria-hidden="false"]');
        await owner.waitForFunction(text =>
            document.querySelector('#widget-quote [aria-hidden="false"]').textContent !== text,
            await active.textContent(), { timeout: 7000 });
        console.log("Transparent quote placement, toggle and rotation passed");
        await click(owner, "Start");
        await click(owner, "Study Goals");
        await click(owner, "Done");
        await owner.getByText("Practice", { exact: true }).first().waitFor();
        await owner.locator(".study-list [data-completed=true]").waitFor();
        await click(owner, "Study Statistics");
        await owner.locator("dt").filter({ hasText: "Biology" }).waitFor();
        await click(owner, "Study History");
        await owner.getByLabel("Task or subject").fill("Biology");
        await owner.locator("#widget-history strong").filter({ hasText: "Practice" }).waitFor();
        const guest = await browser.newPage();
        await guest.goto(vite.resolvedUrls.local[0] + "#guest-room");
        await guest.getByRole("button", { name: "Pause", exact: true }).waitFor();
        await checkCloudMotion(guest, ".guest-clouds canvas");
        assert.equal(await guest.getByText("Study history", { exact: true }).count(), 0);
        assert.deepEqual(errors, []);
        console.log("Browser flow passed for owner and member, mobile refresh and subject progress");
    } finally {
        await browser?.close();
        await vite.close();
    }
};
