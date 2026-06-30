import { Buffer } from 'node:buffer'
import { segment } from '@14kay/icqq-plus'
import puppeteer from 'puppeteer'
import type { ImageElem } from '@14kay/icqq-plus'
import type { Browser, Page } from 'puppeteer'
import type { HtmlRenderOptions, RendererConfig, RendererViewport } from './types'

interface PendingAcquire {
	resolve: (page: Page) => void
	reject: (error: Error) => void
	timer: NodeJS.Timeout
}

const DEFAULT_VIEWPORT: RendererViewport = {
	width: 800,
	height: 600,
	deviceScaleFactor: 2,
}

export class RendererService {
	private browser?: Browser
	private readonly available: Page[] = []
	private readonly leased = new Set<Page>()
	private readonly pending: PendingAcquire[] = []
	private closing = false

	constructor(private readonly config: RendererConfig = {}) {}

	async htmlToImage(html: string, options: HtmlRenderOptions = {}): Promise<Buffer> {
		const timeoutMs = options.timeoutMs ?? this.config.pool?.renderTimeoutMs ?? 30000
		const page = await this.acquire()
		let reusable = true
		try {
			const viewport = this.resolveViewport(options.viewport)
			await page.setViewport(viewport)
			await page.setContent(html, {
				waitUntil: (options.waitUntil ?? 'networkidle0') as any,
				timeout: timeoutMs,
			})
			if (options.waitForSelector) {
				await page.waitForSelector(options.waitForSelector, { timeout: timeoutMs })
			}

			const screenshotOptions = {
				omitBackground: options.omitBackground,
				clip: options.clip,
			} as const

			if (options.selector) {
				const element = await page.$(options.selector)
				if (!element)
					throw new Error(`未找到 HTML 渲染选择器: ${options.selector}`)
				const buffer = await element.screenshot(screenshotOptions)
				return Buffer.from(buffer)
			}

			const buffer = await page.screenshot({
				...screenshotOptions,
				fullPage: options.fullPage ?? true,
			})
			return Buffer.from(buffer)
		} catch (error) {
			reusable = false
			await this.safeClosePage(page)
			throw error
		} finally {
			if (reusable)
				await this.release(page)
			else
				this.leased.delete(page)
		}
	}

	async htmlToImageSegment(html: string, options?: HtmlRenderOptions): Promise<ImageElem> {
		return segment.image(await this.htmlToImage(html, options))
	}

	async close() {
		this.closing = true
		for (const pending of this.pending.splice(0)) {
			clearTimeout(pending.timer)
			pending.reject(new Error('Renderer is closing'))
		}
		await Promise.all([...this.available, ...this.leased].map(page => this.safeClosePage(page)))
		this.available.length = 0
		this.leased.clear()
		if (this.browser) {
			await this.browser.close().catch(() => undefined)
			this.browser = undefined
		}
		this.closing = false
	}

	private async acquire(): Promise<Page> {
		if (this.closing)
			throw new Error('Renderer is closing')

		const page = this.available.pop()
		if (page && !page.isClosed()) {
			this.leased.add(page)
			return page
		}

		const max = this.config.pool?.max ?? 4
		if (this.leased.size + this.available.length < max) {
			const newPage = await this.newPage()
			this.leased.add(newPage)
			return newPage
		}

		return new Promise<Page>((resolve, reject) => {
			const timer = setTimeout(() => {
				const index = this.pending.findIndex(item => item.timer === timer)
				if (index >= 0)
					this.pending.splice(index, 1)
				reject(new Error('Renderer page acquire timeout'))
			}, this.config.pool?.acquireTimeoutMs ?? 10000)
			this.pending.push({ resolve, reject, timer })
		})
	}

	private async release(page: Page) {
		this.leased.delete(page)
		if (this.closing || page.isClosed())
			return
		await page.setContent('', { waitUntil: 'domcontentloaded' as any, timeout: 5000 }).catch(() => undefined)
		const pending = this.pending.shift()
		if (pending) {
			clearTimeout(pending.timer)
			this.leased.add(page)
			pending.resolve(page)
			return
		}
		this.available.push(page)
	}

	private async newPage() {
		const browser = await this.ensureBrowser()
		const page = await browser.newPage()
		page.setDefaultTimeout(this.config.pool?.renderTimeoutMs ?? 30000)
		return page
	}

	private async ensureBrowser() {
		if (this.browser?.connected)
			return this.browser
		this.browser = await puppeteer.launch({
			headless: (this.config.headless ?? true) as any,
			executablePath: this.config.executablePath,
			args: this.config.launchArgs ?? [
				'--no-sandbox',
				'--disable-setuid-sandbox',
				'--disable-dev-shm-usage',
			],
		})
		this.browser.on('disconnected', () => {
			this.browser = undefined
			this.available.length = 0
			this.leased.clear()
		})
		return this.browser
	}

	private resolveViewport(viewport: HtmlRenderOptions['viewport'] = {}) {
		return {
			...DEFAULT_VIEWPORT,
			...this.config.defaultViewport,
			...viewport,
		}
	}

	private async safeClosePage(page: Page) {
		if (!page.isClosed())
			await page.close().catch(() => undefined)
	}
}

export type { HtmlRenderOptions, RendererConfig, RendererPoolConfig, RendererViewport } from './types'
