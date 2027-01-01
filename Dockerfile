# skipwait.me API server (Cloudflare Containers compatible)
FROM node:22-slim AS build
WORKDIR /app
# GATE-one-tap-nonce (owner, 1 Jan 2027): the page's One Tap client id is a BUILD-TIME constant. vite inlines
# `import.meta.env.VITE_GOOGLE_ONE_TAP_CLIENT_ID` into the bundle during `pnpm build` below, so a container built without
# one serves a page whose One Tap can never initialise - no runtime environment can put it back. That is why three
# journeys in the deploy gate waited fifteen seconds for a prompt that could not exist.
#
# Two builds, two different values, deliberately: the production image is built where the real client id is set, and
# CI and the gate build with a fake one derived from the run id (the gate writes it into .env.production.local, which
# .gitignore excludes and .dockerignore does not). Do not "tidy" these into one value: the fake id is what keeps CI
# from holding a real Google credential, and the real id is what production needs to show the prompt at all.
RUN npm install -g pnpm@10.34.7
COPY package.json pnpm-lock.yaml ./
COPY patches ./patches
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production PORT=3000
COPY --from=build /app/dist ./dist
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/drizzle ./drizzle
COPY commit-sha.txt ./commit-sha.txt
EXPOSE 3000
CMD ["node", "dist/index.js"]
