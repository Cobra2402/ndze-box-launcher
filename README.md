# NDZE Launcher v3.0.0

Официальный ультра-чистый минималистичный **Vulkan** PvP-лаунчер для сервера **`mc.ndze.com`** — **официальный вход через Microsoft (лицензия `login.live.com`), Ely.by (`authserver.ely.by` + автоматический `authlib-injector`) и защищённые локальные аккаунты NDZE**, поддержка **Minecraft 1.21.4, 1.21.11 и 26.3** (Fabric), **24 темы оформления**, отдельная вкладка **«📰 Новости» с Discord (`discord.gg/K8Dr95WcHp`)**, **Мастер оптимизации ПК**, усиленная безопасность (`Electron Sandbox + CSP + Windows DPAPI + HMAC-SHA256`), HD-логотип и 3D-аватарки.

---

## Скачать последнюю версию
- **[Скачать NDZE-Launcher-Setup-3.0.0.exe (Windows x64)](https://github.com/Cobra2402/ndze-box-launcher/releases/download/v3.0.0/NDZE-Launcher-Setup-3.0.0.exe)**
- **[Все релизы и история версий](https://github.com/Cobra2402/ndze-box-launcher/releases)**
- **[Discord-канал новостей (`#📢│новости`)](https://discord.gg/K8Dr95WcHp)**

> Если лаунчер уже установлен, нажмите **`↻`** в правом верхнем углу окна → **«⬇ Обновить»** — новая версия скачается и установится автоматически.

---

## История обновлений (Changelog)

### v3.0.0 *(Текущая версия — Официальный вход Microsoft + Ely.by)*
- **Официальный вход через Microsoft (Лицензия Minecraft Java Edition):**
  - Открывает изолированное окно напрямую на официальном сайте **`https://login.live.com`** (OAuth2 + Xbox Live + XSTS + Minecraft Services) — пароль вводится только на сайте Microsoft, лаунчер его не видит.
  - Автоматическое обновление токенов перед запуском, реальные `--uuid`, `--accessToken` и `--userType msa` — работает на всех лицензионных серверах (`Hypixel`, `Realms`, `mc.ndze.com` и др.).
- **Официальный вход через Ely.by + авто-`authlib-injector`:**
  - Авторизация напрямую через официальный сервер **`https://authserver.ely.by`** с поддержкой **2FA (TOTP)** и прямой ссылкой на официальный сайт `account.ely.by` (пароль на ПК не сохраняется).
  - При запуске игры с аккаунтом Ely.by лаунчер сам скачивает официальный **`authlib-injector.jar`** (проверка `SHA-256`) и подключает `-javaagent:authlib-injector.jar=ely.by` — работают официальные скины, плащи и сервера Ely.by!
- **Мульти-аккаунт и шифрование Windows DPAPI:**
  - Переключение между сохранёнными аккаунтами **Microsoft**, **Ely.by** и **NDZE** в 1 клик во вкладке **«Аккаунт»**.
  - Токены шифруются встроенным **Windows DPAPI (`Electron safeStorage`)**, а сессии защищены подписью `HMAC-SHA256`.

### v2.9.1 & v2.9.0
- Ультра-чистое главное меню без скролла и наложений + исправление 8 багов (`taskkill`, кэш обоев/аватарок, тёмный список разрешений, консоль, сброс при выходе).

### v2.8.0 – v2.0.0
- 24 темы оформления, вкладка «📰 Новости» с Discord, аудит безопасности (`Electron Sandbox`, `CSP`), HD-логотип `512×512`, 3D-аватарки, Мастер оптимизации ПК, `BadOptimizations`, `Krypton`, `Dynamic FPS`, `AboveNormal`, Vulkan API (`VulkanMod`) и поддержка `1.21.4`, `1.21.11`, `26.3`.
