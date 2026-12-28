# Mobius Personas

Portal para administrar personas de marca y sus cuentas en X e Instagram. Usa solo APIs oficiales.

## Producción (Netlify)

Netlify publica `public/` y las funciones de `netlify/functions/`. Los datos se guardan en Netlify Blobs.

Variables de entorno, a cargar en Netlify (nunca en el repo):

| Variable | Qué es |
|---|---|
| `GOOGLE_CLIENT_ID` | ID de cliente de OAuth, tipo Aplicación web |
| `ALLOWED_EMAILS` | Correos con acceso, separados por coma |
| `APP_SECRET` | Solo para Instagram: cifra sus tokens. Resultado de `openssl rand -hex 32` |
| `GEMINI_API_KEY` | Clave de Google AI Studio, para los borradores |
| `BUFFER_API_KEY` | Clave personal de Buffer, para publicar en X |
| `GEMINI_MODEL` | Opcional. Por defecto, `gemini-helium` |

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
4. Pegarlo en el portal. Una función diaria actualiza los datos y renueva los tokens.

## X

La cuenta se conecta en Buffer y después se vincula desde el portal. El plan gratuito admite
3 cuentas y 10 posteos programados en cada una.

1. **Proponer:** Gemini escribe borradores con la voz de la persona.
2. **Revisar:** se corrigen el texto y el horario.
3. **Aprobar:** recién ahí el posteo va a Buffer. Nada se publica sin aprobación.

Las personas son seudónimos manejados por alguien que revisa cada texto. El portal pide a Gemini que no
invente experiencias ni testimonios, frena textos parecidos entre cuentas y marca por defecto como
hechos con IA los que escribió Gemini.

Reglas de X: https://docs.x.com/developer-guidelines
