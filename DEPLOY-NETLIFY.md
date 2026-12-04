# Online Board на Netlify

Netlify публикует интерфейс из `dist` и направляет запросы `/api/board` в функцию `board`.
Данные доски хранятся в PostgreSQL.

## 1. Подготовьте базу

1. Создайте проект в [Neon Console](https://console.neon.tech/) или откройте существующий.
   Для нового проекта выберите регион рядом с регионом функций Netlify.
2. В **Connect** выберите нужную ветку и базу, включите **Connection pooling** и скопируйте
   строку подключения. В имени хоста будет `-pooler`. [Подключение Node.js к Neon](https://neon.com/docs/guides/node)
3. Выполните содержимое [db/schema.sql](db/schema.sql) в **SQL Editor** выбранной базы.
   Можно применить ту же схему командой `npm.cmd run db:migrate` после настройки `.env`
   по [инструкции для локального запуска](README.md#локальный-запуск).
   Повторное применение схемы сохраняет данные доски.

## 2. Подключите репозиторий

1. В Netlify откройте **Add new project → Import an existing project**, выберите Git-провайдера,
   репозиторий и ветку для публикации. [Импорт проекта из Git](https://docs.netlify.com/manage/projects/add-new-project/#import-from-an-existing-repository)
2. Сверьте настройки сборки с [netlify.toml](netlify.toml).

   | Настройка | Значение |
   | --- | --- |
   | Build command | `npm run build` |
   | Publish directory | `dist` |
   | Functions directory | `netlify/functions` |
   | Node.js | `24` |

3. В **Project configuration → Environment variables** добавьте `DATABASE_URL` со строкой
   подключения к Neon. Отметьте её как секрет и выберите контекст **Production**.
   Если доступен выбор области действия, укажите **Functions**. [Переменные окружения функций](https://docs.netlify.com/build/functions/environment-variables/), [области действия переменных](https://docs.netlify.com/build/environment-variables/overview/#scopes)
4. Запустите деплой. Если добавили или изменили `DATABASE_URL` после публикации, запустите
   новый деплой, чтобы функция получила это значение.

Для изолированных Deploy Previews задайте `DATABASE_URL` с отдельной базой или веткой Neon.
Команда сборки копирует статические файлы, а схему PostgreSQL нужно применить отдельно.
Загрузка одной папки `dist` через Netlify Drop публикует интерфейс без функции `board`.

## 3. Проверьте сайт

1. Откройте `/api/board` на домене сайта. Ожидается HTTP 200 и JSON с `schemaVersion: 1`,
   `revision` и `objects`.
2. Откройте доску в двух вкладках. Сделайте небольшую правку и проверьте, что она появилась
   во второй вкладке и сохранилась после перезагрузки страницы.

Доска передаётся потоковым ответом, а большие изменения отправляются частями.
[Лимиты Netlify Functions](https://docs.netlify.com/build/functions/configuration/)

Для локальной проверки функции и маршрута `/api/board` настройте `.env`, соберите
статику командой `npm.cmd run build` и запустите `npx.cmd netlify@latest dev`. В macOS и Linux
используйте `npm` и `npx`. [Локальная разработка функций](https://docs.netlify.com/api-and-cli-guides/cli-guides/manage-functions/)
