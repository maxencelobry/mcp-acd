FROM node:24-alpine
WORKDIR /app
COPY dist/mcp-acd.mjs LICENSE ./
RUN mkdir /files && chown node /files
ENV HOST=0.0.0.0 PORT=3000 ACD_FOLDER=/files NODE_ENV=production
VOLUME /files
USER node
EXPOSE 3000
CMD ["node", "mcp-acd.mjs", "--http"]
