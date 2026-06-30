/*
 * @Description: Kolaris
 * @Author: 14K
 * @Date: 2024-11-14 23:32:56
 * @LastEditTime: 2024-11-21 21:38:02
 * @LastEditors: 14K
 */

import path from 'node:path'
import process from 'node:process'
import { Client } from '@14kay/icqq-plus'
import * as fsExtra from 'fs-extra'
import type { ImageElem, Sendable } from '@14kay/icqq-plus'
import type { Buffer } from 'node:buffer'
import { RendererService } from './../render'
import { KolarisError } from './../utils'
import { online } from './online'
import type { HtmlRenderOptions } from './../render'
import type { KolarisConfig, PluginJson, PluginRuntime } from './types'

export class Kolaris extends Client {
	pluginActivedMap: Map<string, PluginRuntime> = new Map()
	/* 插件目录 */
	pluginDir: string = ''
	/* 插件信息 用于记录 并在bot重启后重载 */
	pluginFilePath: string = path.resolve(process.cwd(), 'plugin.json')
	/* BOT启用的插件列表 */
	pluginList: PluginJson = {
		enabled: [],
		error: [],
		actived: [],
	}

	runAt: number = Date.now()
	private renderer?: RendererService
	private listenerInitialized = false
	private shuttingDown = false

	constructor(public kolarisConfig: KolarisConfig) {
		const { config, uin, pluginDir } = kolarisConfig
		super(uin, config)
		if (!fsExtra.pathExistsSync(this.pluginFilePath)) {
			fsExtra.ensureFileSync(this.pluginFilePath)
			this.savePluginFile()
		}
		this.pluginList = fsExtra.readJSONSync(this.pluginFilePath)
		this.pluginDir = path.resolve(process.cwd(), pluginDir || 'plugins')
	}

	get render() {
		if (!this.renderer)
			this.renderer = new RendererService(this.kolarisConfig.renderer)
		return this.renderer
	}

	async htmlToImage(html: string, options?: HtmlRenderOptions): Promise<Buffer> {
		return this.render.htmlToImage(html, options)
	}

	async htmlToImageSegment(html: string, options?: HtmlRenderOptions): Promise<ImageElem> {
		return this.render.htmlToImageSegment(html, options)
	}

	async sendMessage2Masters(message: Sendable) {
		if (!this.kolarisConfig.master)
			throw new KolarisError('You dont provide master uin')
		if (Array.isArray(this.kolarisConfig.master)) {
			await Promise.all(this.kolarisConfig.master.map(uin => this.sendPrivateMsg(uin, message)))
			return
		}
		await this.sendPrivateMsg(this.kolarisConfig.master, message)
	}

	// 保存插件列表到plugin.json
	async savePluginFile() {
		return fsExtra.writeJson(this.pluginFilePath, this.pluginList, { spaces: 2 })
	}

	// 保存单个插件的配置到package.json
	async savePluginConfig() {
		const tasks = []
		for (const runtime of this.pluginActivedMap.values()) {
			tasks.push((async () => {
				if (await fsExtra.pathExists(runtime.info.packagePath)) {
					await fsExtra.writeJson(runtime.info.packagePath, runtime.config, { spaces: 2 })
				}
			})())
		}
		await Promise.all(tasks)
	}

	initListener() {
		if (this.listenerInitialized)
			return
		this.listenerInitialized = true

		this.on('system.login.slider', () => {
			const listenInput = () => {
				process.stdin.once('data', (data: Buffer) => {
					const ticket = String(data).trim()
					if (!ticket)
						listenInput()
					this.submitSlider(ticket)
				})
			}
			listenInput()
		})

		this.on('system.login.qrcode', () => {
			process.stdin.once('data', () => {
				this.login()
			})
		})

		this.on('system.login.device', () => {
			process.stdin.once('data', () => {
				this.login()
			})
		})

		process.once('SIGINT', async () => {
			await this.shutdown()
			process.exit()
		})
	}

	async shutdown() {
		if (this.shuttingDown)
			return
		this.shuttingDown = true
		this.log('Kolaris is shutting down...', 'warn')
		try {
			await Promise.all([
				this.savePluginFile(),
				this.savePluginConfig(),
			])
			await Promise.all([...this.pluginActivedMap.values()].map(runtime => runtime.dispose()))
			this.pluginActivedMap.clear()
			if (this.renderer)
				await this.renderer.close()
		} catch (e) {
			this.log(`Error during shutdown: ${e}`, 'error')
		} finally {
			this.shuttingDown = false
		}
	}

	log(message: string, type: 'debug' | 'info' | 'warn' | 'error' | 'fatal' | 'mark' | 'trace' = 'info') {
		this.logger[type](`${this.kolarisConfig.logPrefix || 'Kolaris'} - ${message}`)
		return `${this.kolarisConfig.logPrefix || 'Kolaris'} - ${message}`
	}

	start() {
		this.login(this.kolarisConfig.password || undefined)
		this.once('system.online', online.bind(this))
		this.initListener()
	}

	async wait(time: number) {
		return new Promise(resolve => setTimeout(() => resolve(true), time))
	}

	randomFrom(min: number, max: number): number {
		return Math.floor(Math.random() * (max - min + 1) + min)
	}
}
