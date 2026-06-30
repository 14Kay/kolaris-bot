# Migration Guide

## 插件入口

旧写法：

```js
const { defineBotPlugin, Plugin } = require('kolaris-bot')

module.exports = defineBotPlugin({
	setup(client, config) {
		const plugin = new Plugin(client, config)
		plugin.onGroupMessage(event => event.reply('pong'))
		return plugin
	},
})
```

新写法：

```js
const { defineBotPlugin } = require('kolaris-bot')

module.exports = defineBotPlugin({
	setup(ctx) {
		ctx.on.groupMessage(event => event.reply('pong'))
	},
})
```

## Middleware

旧写法：每个 handler 里手动创建 `MessageMiddleware`。

新写法：使用 `ctx.message` 或快捷 `ctx.command()` 注册路由。

```ts
ctx.message
	.groupId(369877448)
	.sender(619113277)
	.equal('/status')
	.use(event => event.reply('ok'))
```

## 生命周期

所有通过 `ctx` 创建的监听、定时器、HTTP/WS/DB 资源都会自动绑定到插件作用域。需要自定义清理时使用：

```ts
ctx.dispose(async () => {
	// cleanup
})
```

## 模块格式

为了可靠热卸载，插件运行产物建议保持 CommonJS。普通 Node ESM 模块会被 Node 缓存在同一进程内，不能可靠清理依赖缓存。
