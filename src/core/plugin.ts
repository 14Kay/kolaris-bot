import { createRequire } from 'node:module'
import path from 'node:path'
import process from 'node:process'
import * as fsExtra from 'fs-extra'
import { createPluginContext } from './../plugin/context'
import { PluginScope } from './../plugin/scope'
import { getDirName, KolarisError } from './../utils'
import type { BotPlugin } from './../plugin/types'
import type { Kolaris } from './index'
import type { PluginInfo, PluginManifest, PluginRuntime } from './types'

const require = createRequire(path.join(process.cwd(), 'package.json'))

const resultTextMap = {
	success: '插件载入成功',
	error: '插件载入失败',
	uninstallSuccess: '插件卸载成功',
	uninstallError: '插件卸载失败',
}

const logError = function (this: Kolaris, message: string, error: Error) {
	this.log(message, 'error')
	this.log(error.message, 'error')
}

export async function getLocalPlugins(this: Kolaris) {
	const pluginDirs = getDirName(this.pluginDir)
	const pluginList: PluginInfo[] = []

	for (const dir of pluginDirs) {
		const pluginPath = path.join(this.pluginDir, dir)
		const packagePath = path.join(pluginPath, 'package.json')
		try {
			const manifest = await fsExtra.readJSON(packagePath) as PluginManifest

			pluginList.push({
				id: dir,
				dir,
				path: pluginPath,
				packagePath,
				info: manifest,
			})
		} catch (error: any) {
			this.log(`跳过插件目录 ${dir}: 无法读取 package.json (${error.message})`, 'warn')
		}
	}

	return pluginList
}

export async function loadSavedPlugins(this: Kolaris) {
	this.pluginList.actived = []
	this.pluginList.error = []

	const localPlugins = await getLocalPlugins.call(this)
	const pluginMap = new Map(localPlugins.map(plugin => [plugin.id, plugin]))

	await Promise.all(
		this.pluginList.enabled.map(async (pluginId) => {
			const plugin = pluginMap.get(pluginId)
			if (!plugin) {
				this.pluginList.error.push(pluginId)
				this.log(`启用插件失败: 未找到插件 ${pluginId}`, 'error')
				return
			}

			try {
				await enablePlugin.call(this, plugin)
				this.pluginList.actived.push(plugin.id)
			} catch {
				this.pluginList.error.push(plugin.id)
			}
		}),
	)

	await this.savePluginFile()
	return {
		success: this.pluginList.actived.length,
		error: this.pluginList.error.length,
	}
}

export async function enablePlugin(this: Kolaris, plugin: PluginInfo) {
	const { id, info, path: pluginPath } = plugin
	this.log(`正在载入插件: ${id} ...`)
	const scope = new PluginScope({ name: id, logger: this.logger })

	try {
		if (this.pluginActivedMap.has(id))
			await disablePlugin.call(this, id)

		if (info.type === 'module') {
			throw new KolarisError(`插件 ${id} 是 ESM/module 类型。Node 原生 ESM 不能在同一进程内可靠卸载，请将插件构建为 CommonJS。`)
		}

		const _plugin = require(pluginPath)
		const pluginModule: BotPlugin = _plugin.default || _plugin
		if (!pluginModule?.setup)
			throw new KolarisError(`插件 ${id} 缺少 setup(ctx) 方法`)

		const ctx = createPluginContext({
			bot: this,
			name: id,
			config: info,
			scope,
		})
		const setupResult = await pluginModule.setup(ctx, info)
		const runtime: PluginRuntime = {
			id,
			info: plugin,
			config: info,
			scope,
			setupResult,
			dispose: async () => {
				if (setupResult && typeof (setupResult as any).dispose === 'function')
					await (setupResult as any).dispose()
				await scope.close()
			},
		}
		this.pluginActivedMap.set(id, runtime)
		return this.log(`${resultTextMap.success}: ${id}`)
	} catch (e: any) {
		await scope.close()
		logError.call(this, `${resultTextMap.error}: ${id}`, e)
		this.pluginActivedMap.delete(id)
		throw new KolarisError(e.message)
	}
}

export async function disablePlugin(this: Kolaris, id: string) {
	this.log(`正在卸载插件: ${id}`)
	try {
		const runtime = this.pluginActivedMap.get(id)
		if (runtime)
			await runtime.dispose()
		if (runtime)
			deleteCache(runtime.info.path)
		this.pluginActivedMap.delete(id)
		return this.log(`${resultTextMap.uninstallSuccess}: ${id}`)
	} catch (e: any) {
		logError.call(this, `${resultTextMap.uninstallError}: ${id}`, e)
		throw new KolarisError(e.message)
	}
}

export function deleteCache(modulePath: string) {
	try {
		const resolvedPath = require.resolve(modulePath)
		const mod = require.cache[resolvedPath]

		if (!mod)
			return

		if (mod.children) {
			mod.children.forEach((child) => {
				if (child.id.startsWith(path.dirname(mod.id)))
					deleteCache(child.id)
			})
		}

		if (mod.parent) {
			const idx = mod.parent.children.indexOf(mod)
			if (idx >= 0)
				mod.parent.children.splice(idx, 1)
		}

		delete require.cache[resolvedPath]
	} catch {
		// 忽略无法解析的路径错误
	}
}
