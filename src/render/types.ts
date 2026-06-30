export interface RendererViewport {
	width: number
	height: number
	deviceScaleFactor?: number
}

export interface RendererPoolConfig {
	max?: number
	acquireTimeoutMs?: number
	renderTimeoutMs?: number
}

export interface RendererConfig {
	enabled?: boolean
	executablePath?: string
	headless?: boolean | 'shell'
	launchArgs?: string[]
	defaultViewport?: RendererViewport
	pool?: RendererPoolConfig
}

export interface HtmlRenderOptions {
	viewport?: Partial<RendererViewport>
	selector?: string
	fullPage?: boolean
	omitBackground?: boolean
	waitUntil?: 'load' | 'domcontentloaded' | 'networkidle0' | 'networkidle2'
	waitForSelector?: string
	timeoutMs?: number
	clip?: {
		x: number
		y: number
		width: number
		height: number
	}
}
