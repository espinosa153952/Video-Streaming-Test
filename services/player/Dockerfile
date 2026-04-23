FROM nginx:1.25-alpine
WORKDIR /usr/share/nginx/html
COPY public/ /usr/share/nginx/html/
COPY nginx-player.conf /etc/nginx/conf.d/default.conf
EXPOSE 8080
