import { segment } from '@14kay/icqq-plus'
import type { Forwardable } from '@14kay/icqq-plus'
import { disablePlugin, enablePlugin, getLocalPlugins } from './plugin'
import type { Kolaris } from './index'
import type { PluginInfo } from './types'

export async function management(this: Kolaris, command: string, pluginName: string) {
	const pluginCmdList = ['on', 'off', 'reboot', 'list', 'active']
	const lowerCommand = command.toLowerCase()
	if (!pluginCmdList.includes(lowerCommand))
		return `未知命令 ${command}`

	if ((lowerCommand === 'on' || lowerCommand === 'off' || lowerCommand === 'reboot') && !pluginName)
		return '请输入插件名称'

	const pluginList = await getLocalPlugins.call(this)
	const plugin = findPlugin(pluginList, pluginName)
	type PluginHandler = (pluginName: string, plugin: PluginInfo) => Promise<string>
	type CommandType = 'on' | 'off' | 'reboot'
	const commandHandlers: Record<CommandType, PluginHandler> = {
		on: handlePluginOn,
		off: handlePluginOff,
		reboot: handlePluginReboot,
	}

	if (commandHandlers[lowerCommand as CommandType]) {
		if (!plugin)
			return `未找到插件 ${pluginName}`
		return await commandHandlers[lowerCommand as CommandType].call(this, pluginName, plugin)
	}

	switch (lowerCommand) {
		case 'list':
			return generatePluginList.call(this, pluginList)
		case 'active':
			return generateActivePluginList.call(this)
	}
}

function findPlugin(pluginList: PluginInfo[], pluginName: string) {
	return pluginList.find(plugin => plugin.id === pluginName || plugin.dir === pluginName || plugin.info.displayName === pluginName)
}

async function handlePluginOn(this: Kolaris, pluginName: string, plugin: PluginInfo): Promise<string> {
	if (this.pluginActivedMap.has(plugin.id))
		return `插件 ${pluginName} 已经启用，无需重复操作`

	try {
		await enablePlugin.call(this, plugin)
		this.pluginList.enabled.push(plugin.id)
		this.pluginList.actived.push(plugin.id)
		this.pluginList.enabled = Array.from(new Set(this.pluginList.enabled))
		this.pluginList.actived = Array.from(new Set(this.pluginList.actived))
		this.pluginList.error = this.pluginList.error.filter(id => id !== plugin.id)
		await this.savePluginFile()
		return `启用插件 ${plugin.id} 成功`
	} catch (e: any) {
		return `启用插件 ${pluginName} 失败\n${e.message}`
	}
}

async function handlePluginOff(this: Kolaris, pluginName: string, plugin: PluginInfo) {
	if (!this.pluginActivedMap.has(plugin.id))
		return `插件 ${pluginName} 已禁用 无需重复操作`

	try {
		await disablePlugin.call(this, plugin.id)
		this.pluginList.enabled = this.pluginList.enabled.filter(id => id !== plugin.id)
		this.pluginList.actived = this.pluginList.actived.filter(id => id !== plugin.id)
		this.pluginList.error = this.pluginList.error.filter(id => id !== plugin.id)
		await this.savePluginFile()
		return `禁用插件 ${plugin.id} 成功`
	} catch (e: any) {
		return `禁用插件 ${pluginName} 失败\n${e.message}`
	}
}

async function handlePluginReboot(this: Kolaris, pluginName: string, plugin: PluginInfo) {
	try {
		if (this.pluginActivedMap.has(plugin.id))
			await disablePlugin.call(this, plugin.id)

		await enablePlugin.call(this, plugin)
		this.pluginList.enabled.push(plugin.id)
		this.pluginList.actived.push(plugin.id)
		this.pluginList.enabled = Array.from(new Set(this.pluginList.enabled))
		this.pluginList.actived = Array.from(new Set(this.pluginList.actived))
		this.pluginList.error = this.pluginList.error.filter(id => id !== plugin.id)
		await this.savePluginFile()
		return `重启插件 ${plugin.id} 成功`
	} catch (e: any) {
		return `重启插件 ${pluginName} 失败\n${e.message}`
	}
}

async function generatePluginList(this: Kolaris, pluginList: PluginInfo[]) {
	const messages: Forwardable[] = pluginList.map(plugin => ({
		nickname: this.nickname,
		time: Math.round(new Date().getTime() / 1000),
		user_id: this.uin,
		message: [
			plugin.id,
			`目录: ${plugin.dir}`,
			`版本: ${plugin.info.version || '-'}`,
			`描述: ${plugin.info.description || '-'}`,
		].join('\n'),
	}))

	const xml = await this.makeForwardMsg(messages)
	return segment.json(xml.data)
}

async function generateActivePluginList(this: Kolaris) {
	const runtimes = Array.from(this.pluginActivedMap.values())
	if (runtimes.length === 0)
		return '当前没有启用的插件'

	const active: Forwardable[] = runtimes.map(runtime => ({
		nickname: this.nickname,
		time: Math.round(new Date().getTime() / 1000),
		user_id: this.uin,
		message: [
			runtime.id,
			`目录: ${runtime.info.dir}`,
			`版本: ${runtime.config.version || '-'}`,
			`描述: ${runtime.config.description || '-'}`,
		].join('\n'),
	}))

	const xml = await this.makeForwardMsg(active)
	return segment.json(xml.data)
}
