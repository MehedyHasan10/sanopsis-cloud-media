# Rendered Nginx sites (generated, not committed)

`deploy/scripts/render-nginx.sh` writes the CloudMedia server blocks here from
`../templates/*.conf.template` and `.env.prod`. Review them, then link them into
`/etc/nginx/sites-enabled/` **only after** `sudo nginx -t` passes. See docs/DEPLOYMENT.md
("Nginx"). Never edit these files by hand: change `.env.prod` or the template and re-render.
