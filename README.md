# Mobius Personas

Portal para administrar personas de marca y sus cuentas en X e Instagram. Usa solo APIs oficiales.

## Producción (Netlify)

Netlify publica `public/` y las funciones de `netlify/functions/`. Los datos se guardan en Netlify Blobs.

Variables de entorno, a cargar en Netlify (nunca en el repo):

| Variable | Qué es |
|---|---|
| `GOOGLE_CLIENT_ID` | ID de cliente de OAuth, tipo Aplicación web |
| `ALLOWED_EMAILS` | Correos con acceso, separados por coma |
| `APP_SECRET` | Resultado de `openssl rand -hex 32` |

En Google Cloud, el cliente de OAuth necesita como orígenes autorizados de JavaScript la dirección
del sitio en Netlify y, para uso local, `http://localhost` y `http://localhost:4000`.

## Local

    npm install
    cp .env.example .env   # y completarlo
    npm start              # http://localhost:4000
    npm test

En local los datos quedan en `data/`, separados de los de producción.

## Instagram

1. Crear una app de tipo Business en https://developers.facebook.com/apps y agregarle Instagram.
2. Pasar la cuenta a profesional y dejarla pública.
3. En "API setup with Instagram login", agregar la cuenta y generar su token.
4. Pegarlo en el portal. Una función diaria renueva los tokens antes de que venzan.

## X

Se va a conectar por Buffer (pendiente). Las cuentas automatizadas tienen que llevar la etiqueta
"Automated" y aclarar en la bio quién las opera: https://docs.x.com/developer-guidelines
