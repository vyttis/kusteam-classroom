import { createClient } from "@supabase/supabase-js"
import { devices, expect, test, type BrowserContext, type Page } from "@playwright/test"
import account from "./teacher-account.json"

const BASE_URL = process.env.E2E_LOCAL_URL || "http://localhost:3000"

// The same disposable Supabase stack and teacher as full-lesson.spec.ts.
// This test never uses a hosted project, SUNO credentials, or an AI API.
test("Music Lab: five isolated teams, manual SUNO handoff, V2 and reflection", async ({ browser }) => {
  test.setTimeout(180_000)
  const contexts: BrowserContext[] = []
  const teacherContext = await browser.newContext({ baseURL: BASE_URL, permissions: ["clipboard-read", "clipboard-write"] })
  contexts.push(teacherContext)
  const teacher = await teacherContext.newPage()
  const participants: { page: Page; token: string; id: string; submissionId: string; draft: Record<string, unknown> }[] = []
  try {
    await teacher.goto("/vedejui")
    await teacher.locator("#email").fill(account.email)
    await teacher.locator("#password").fill(account.password)
    await teacher.getByRole("button", { name: "Prisijungti", exact: true }).click()
    await expect(teacher).toHaveURL(/\/dashboard$/)
    await teacher.goto("/music-lab")
    await teacher.getByTestId("music-session-title").fill(`E2E Kalėdinės giesmės ${Date.now()}`)
    const creation = teacher.waitForResponse((res) => res.url().endsWith("/api/music-lab/sessions") && res.request().method() === "POST")
    await teacher.getByTestId("music-create-session").click()
    const created = await creation
    expect(created.status(), await created.text()).toBe(201)
    const { session } = await created.json()
    await expect(teacher).toHaveURL(new RegExp(`/music-lab/${session.id}$`))
    await expect(teacher.getByTestId("music-session-code")).toHaveText(session.code)

    // Independent browsers, one with a phone viewport. Joins are concurrent,
    // so the database's five-team limit must work across requests.
    await Promise.all(Array.from({ length: 5 }, async (_, index) => {
      const context = await browser.newContext({ baseURL: BASE_URL, ...(index === 0 ? devices["iPhone 13"] : {}) })
      contexts.push(context)
      const page = await context.newPage()
      await page.goto(`/musiclab?session=${session.code}`)
      await page.getByTestId("music-team-name").fill(`Giesmė ${index + 1}`)
      const joinResponse = page.waitForResponse((res) => res.url().endsWith("/api/music-lab/join") && res.request().method() === "POST")
      await page.getByTestId("music-join").click()
      const joined = await joinResponse
      expect(joined.status(), await joined.text()).toBe(201)
      const membership = await joined.json()
      expect(JSON.stringify(membership)).not.toMatch(/token_hash|teacher_id|join_id/)
      await expect(page.getByTestId("music-title")).toBeVisible()
      participants[index] = { page, token: membership.session_token, id: membership.team.id, submissionId: "", draft: {} }
    }))

    const outsider = await browser.newContext({ baseURL: BASE_URL })
    contexts.push(outsider)
    const sixth = await outsider.request.post("/api/music-lab/join", { data: { code: session.code, name: "Šešta komanda" } })
    expect(sixth.status(), await sixth.text()).toBe(409)
    expect((await outsider.request.get(`/api/music-lab/sessions/${session.id}`)).status()).toBe(401)
    expect((await outsider.request.get(`/api/music-lab/state?code=${session.code}`)).status()).toBe(401)

    for (const [index, participant] of participants.entries()) {
      const { page } = participant
      await page.getByTestId("music-title").fill(`Žiemos šviesa ${index + 1}`)
      await page.getByTestId("music-lyrics").fill(`[Verse 1]\nSnaigės tyliai sukasi nakty,\nŠviesą nešam savo širdy.\n\n[Chorus]\nKalėdų rytą būkim drauge,\nTegul gerumas niekad neužges.\n\n[Verse 2]\nKomandos numeris ${index + 1}.`)
      await page.getByTestId("music-message").fill("Bendrystė ir viltis")
      const customStyle = `Christmas choir, 90 BPM, piano and bells, hopeful mood, clear Lithuanian pronunciation. Team ${index + 1}.`
      await page.getByTestId("music-style").fill(customStyle)
      // Reload before submitting: both custom lyrics and manual English
      // edits must survive, rather than being rebuilt from the defaults.
      await page.reload()
      await expect(page.getByTestId("music-style")).toHaveValue(customStyle)
      await expect(page.getByTestId("music-title")).toHaveValue(`Žiemos šviesa ${index + 1}`)
      const submission = page.waitForResponse((res) => res.url().endsWith("/api/music-lab/submit") && res.request().method() === "POST")
      await page.getByTestId("music-submit").click()
      const submitted = await submission
      expect(submitted.status(), await submitted.text()).toBe(201)
      const { submission: row } = await submitted.json()
      participant.submissionId = row.id
      participant.draft = Object.fromEntries(["title", "lyrics", "message", "genre", "tempo", "vocal", "instruments", "mood", "instructions", "style_prompt"].map((key) => [key, row[key]]))
      const headers = { "x-session-token": participant.token }
      const state = await page.request.get(`/api/music-lab/state?code=${session.code}`, { headers })
      expect(state.status(), await state.text()).toBe(200)
      const own = await state.json()
      expect(own.team.id).toBe(participant.id)
      expect(own.submissions).toHaveLength(1)
      expect(own.submissions[0].team_id).toBe(participant.id)
      expect(JSON.stringify(own)).not.toMatch(/token_hash|session_token|join_id|teacher_id/)
      const retry = await page.request.post("/api/music-lab/submit", { headers, data: { code: session.code, version: 1, draft: participant.draft } })
      expect(retry.status(), await retry.text()).toBe(200)
    }

    const snapshot = await teacher.request.get(`/api/music-lab/sessions/${session.id}`)
    expect(snapshot.status(), await snapshot.text()).toBe(200)
    const rows = await snapshot.json()
    expect(rows.teams).toHaveLength(5)
    expect(rows.submissions).toHaveLength(5)
    for (const [index, participant] of participants.entries()) {
      const card = teacher.getByTestId(`music-submission-${participant.submissionId}`)
      await expect(card).toBeVisible()
      await card.getByRole("button", { name: /Lyrics/ }).click()
      await expect.poll(() => teacher.evaluate(() => navigator.clipboard.readText())).toBe(participant.draft.lyrics)
      await card.getByRole("button", { name: /Style/ }).click()
      await expect.poll(() => teacher.evaluate(() => navigator.clipboard.readText())).toBe(participant.draft.style_prompt)
      await card.getByRole("button", { name: /Title/ }).click()
      await expect.poll(() => teacher.evaluate(() => navigator.clipboard.readText())).toBe(participant.draft.title)
      const resultUrl = `https://suno.com/song/${participant.submissionId}`
      if (index === 0) {
        // Exercise the facilitator's actual controls, including the result
        // form. Remaining teams use the same API to keep the run short.
        const generatingResponse = teacher.waitForResponse((res) => res.url().endsWith(`/api/music-lab/submissions/${participant.submissionId}`) && res.request().method() === "PATCH")
        await card.getByRole("button", { name: "Pažymėti: generuojama", exact: true }).click()
        expect((await generatingResponse).status()).toBe(200)
        await card.getByLabel("SUNO kūrinio nuoroda").fill(resultUrl)
        const readyResponse = teacher.waitForResponse((res) => res.url().endsWith(`/api/music-lab/submissions/${participant.submissionId}`) && res.request().method() === "PATCH")
        await card.getByRole("button", { name: "Išsaugoti ir paruošti perklausai", exact: true }).click()
        expect((await readyResponse).status()).toBe(200)
      } else {
        const generating = await teacher.request.patch(`/api/music-lab/submissions/${participant.submissionId}`, { data: { status: "generating", suno_url: null } })
        expect(generating.status(), await generating.text()).toBe(200)
        const ready = await teacher.request.patch(`/api/music-lab/submissions/${participant.submissionId}`, { data: { status: "ready", suno_url: resultUrl } })
        expect(ready.status(), await ready.text()).toBe(200)
      }
      await expect(participant.page.locator(`a[href="${resultUrl}"]`)).toBeVisible()
    }

    await teacher.getByRole("button", { name: "Didysis ekranas", exact: true }).click()
    const presentation = teacher.getByRole("dialog")
    await expect(presentation).toBeVisible()
    await expect(presentation.getByText(session.code, { exact: true })).toBeVisible()
    await expect(presentation.getByRole("heading", { name: "Giesmė 5", exact: true })).toBeVisible()
    await presentation.getByRole("button", { name: "Grįžti į valdymą", exact: true }).click()
    await expect(presentation).not.toBeVisible()

    // A team's capability cannot open another session, and a second real
    // facilitator cannot read or modify the first facilitator's dashboard.
    const secondSession = await teacher.request.post("/api/music-lab/sessions", { data: { title: "E2E izoliuota Music Lab sesija" } })
    const { session: otherSession } = await secondSession.json()
    expect((await participants[0].page.request.get(`/api/music-lab/state?code=${otherSession.code}`, { headers: { "x-session-token": participants[0].token } })).status()).toBe(401)
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!
    expect(["127.0.0.1", "localhost"]).toContain(new URL(supabaseUrl).hostname)
    const admin = createClient(supabaseUrl, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } })
    const secondEmail = `music-other-${Date.now()}@example.test`
    const { data: secondUser, error: createError } = await admin.auth.admin.createUser({ email: secondEmail, password: account.password, email_confirm: true })
    expect(createError).toBeNull()
    const secondUserId = secondUser.user!.id
    try {
      const approved = await admin.from("profiles").update({ status: "active", onboarding_completed: true }).eq("id", secondUserId)
      expect(approved.error).toBeNull()
      const other = await outsider.newPage()
      await other.goto("/vedejui")
      await other.locator("#email").fill(secondEmail)
      await other.locator("#password").fill(account.password)
      await other.getByRole("button", { name: "Prisijungti", exact: true }).click()
      await expect(other).toHaveURL(/\/dashboard$/)
      expect((await other.request.get(`/api/music-lab/sessions/${session.id}`)).status()).toBe(404)
      expect((await other.request.patch(`/api/music-lab/submissions/${participants[0].submissionId}`, { data: { status: "ready", suno_url: "https://suno.com/song/other" } })).status()).toBe(404)
    } finally {
      await admin.auth.admin.deleteUser(secondUserId)
    }

    const first = participants[0]
    await first.page.getByTestId("music-start-v2").click()
    await first.page.getByTestId("music-experiment-parameter").selectOption("tempo")
    await first.page.getByLabel(/Tempas|Tempo/).fill("120")
    await first.page.getByTestId("music-hypothesis").fill("Greitesnis tempas sustiprins džiaugsmingą nuotaiką.")
    const v2Response = first.page.waitForResponse((res) => res.url().endsWith("/api/music-lab/submit") && res.request().method() === "POST")
    await first.page.getByTestId("music-submit").click()
    const v2 = await v2Response
    expect(v2.status(), await v2.text()).toBe(201)
    const { submission: experiment } = await v2.json()
    expect(experiment.version).toBe(2)
    expect(experiment.changed_parameter).toBe("tempo")
    expect(experiment.lyrics).toBe(first.draft.lyrics)
    expect(experiment.tempo).toBe(120)
    const v1 = (await (await teacher.request.get(`/api/music-lab/sessions/${session.id}`)).json()).submissions.find((row: { id: string }) => row.id === first.submissionId)
    expect(v1.tempo).toBe(90)
    expect(v1.style_prompt).toBe(first.draft.style_prompt)

    await first.page.getByTestId("music-reflection").fill("Pakeitėme tempą. DI rezultatas kinta ir dėl atsitiktinumo, todėl vieno bandymo nepakanka priežasčiai įrodyti.")
    const reflectionResponse = first.page.waitForResponse((res) => res.url().endsWith("/api/music-lab/reflection"))
    await first.page.getByTestId("music-save-reflection").click()
    expect((await reflectionResponse).status()).toBe(200)
    await first.page.reload()
    await expect(first.page.getByTestId("music-reflection")).toHaveValue(/Pakeitėme tempą/)

    const closed = await teacher.request.patch(`/api/music-lab/sessions/${session.id}`, { data: { status: "closed" } })
    expect(closed.status()).toBe(200)
    expect((await outsider.request.post("/api/music-lab/join", { data: { code: session.code, name: "Vėluojanti komanda" } })).status()).toBe(409)
    await first.page.reload()
    await expect(first.page.getByTestId("music-reflection")).toHaveValue(/Pakeitėme tempą/)
    expect(await first.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  } finally {
    for (const context of contexts) await context.close()
  }
})
