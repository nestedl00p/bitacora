import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { SiteFooter, SiteHeader } from "@/components/site";

/*
  The privacy policy. Legal text lives here rather than in messages/es.json: it is a document per
  language, reviewed as a whole, not UI strings. An English version would be its own page.

  Keep it true to what the app does. When a feature starts collecting something new, or data goes
  to a new provider, update the matching section and LAST_UPDATED.
*/

// TODO: confirm with the business before launch: the legal name and the inbox that answers privacy requests.
const CONTROLLER = "Bitácora";
const CONTACT_EMAIL = "privacidad@bitacora.app";
const LAST_UPDATED = "11 de noviembre de 2026";

export const metadata: Metadata = {
  title: "Política de privacidad",
  description: "Qué datos trata Bitácora, para qué, con quién los comparte y cómo ejercer tus derechos.",
};

const SECTIONS = [
  { id: "responsable", title: "Quién es responsable" },
  { id: "datos", title: "Qué datos tratamos" },
  { id: "usos", title: "Para qué los usamos" },
  { id: "ia", title: "Asistentes de inteligencia artificial" },
  { id: "proveedores", title: "Con quién compartimos datos" },
  { id: "transferencias", title: "Transferencias internacionales" },
  { id: "cookies", title: "Cookies y almacenamiento en tu dispositivo" },
  { id: "conservacion", title: "Cuánto tiempo los guardamos" },
  { id: "seguridad", title: "Cómo protegemos los datos" },
  { id: "derechos", title: "Tus derechos" },
  { id: "menores", title: "Menores de edad" },
  { id: "cambios", title: "Cambios a esta política" },
  { id: "contacto", title: "Contacto" },
] as const;

type SectionId = (typeof SECTIONS)[number]["id"];

function Section({ id, children }: { id: SectionId; children: ReactNode }) {
  const index = SECTIONS.findIndex((s) => s.id === id);
  return (
    <section id={id} className="scroll-mt-24 border-t border-border pt-8">
      <h2 className="text-xl font-bold tracking-tight sm:text-2xl">
        <span className="mr-2 text-muted">{index + 1}.</span>
        {SECTIONS[index].title}
      </h2>
      <div className="mt-4 space-y-4 leading-relaxed">{children}</div>
    </section>
  );
}

function List({ children }: { children: ReactNode }) {
  return <ul className="list-disc space-y-2.5 pl-5 marker:text-accent">{children}</ul>;
}

function Email() {
  return (
    <a href={`mailto:${CONTACT_EMAIL}`} className="font-semibold text-accent underline-offset-2 hover:underline">
      {CONTACT_EMAIL}
    </a>
  );
}

export default function PrivacyPage() {
  return (
    <div className="flex min-h-dvh flex-col">
      <SiteHeader />
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 pb-20 pt-10 sm:px-6 md:pt-14">
        <h1 className="text-3xl font-black tracking-tight sm:text-4xl">Política de privacidad</h1>
        <p className="mt-2 text-sm text-muted">Última actualización: {LAST_UPDATED}</p>

        <p className="mt-6 text-lg leading-relaxed">
          Bitácora es un servicio para empresas que alquilan maquinaria pesada: lleva la flota, los paros, las lecturas de horómetro, el mantenimiento, los contratos
          y los cobros. Esta política explica qué datos personales tratamos cuando usas el sitio web, la aplicación web o la aplicación móvil de Bitácora, para qué
          los usamos, con quién los compartimos y qué puedes hacer al respecto.
        </p>

        <div className="mt-8 rounded-2xl border border-border bg-surface p-5 shadow-card sm:p-6">
          <h2 className="font-bold">En resumen</h2>
          <ul className="mt-3 space-y-2.5">
            {[
              "No vendemos tus datos ni los usamos para publicidad.",
              "Solo usamos cookies necesarias para mantener tu sesión.",
              "Cada empresa ve únicamente su propia información.",
              "WhatsApp y los asistentes de IA solo funcionan si tu empresa los activa.",
            ].map((line) => (
              <li key={line} className="flex gap-3">
                <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-good-soft text-good">
                  <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <path d="M20 6 9 17l-5-5" />
                  </svg>
                </span>
                <span className="font-medium">{line}</span>
              </li>
            ))}
          </ul>
        </div>

        <nav aria-labelledby="indice" className="mt-8">
          <h2 id="indice" className="text-sm font-semibold uppercase tracking-wider text-muted">
            Contenido
          </h2>
          <ol className="mt-3 grid gap-x-6 gap-y-1 sm:grid-cols-2">
            {SECTIONS.map((s, i) => (
              <li key={s.id}>
                <a href={`#${s.id}`} className="inline-flex min-h-9 items-center rounded-lg text-sm font-medium text-accent hover:underline">
                  {i + 1}. {s.title}
                </a>
              </li>
            ))}
          </ol>
        </nav>

        <div className="mt-10 space-y-10">
          <Section id="responsable">
            <p>
              Cada empresa que usa Bitácora (la «organización») decide qué información registra sobre su personal, sus clientes y sus operaciones. Para esos datos, la
              organización es la responsable, y {CONTROLLER} los trata por encargo suyo, solo para prestarle el servicio.
            </p>
            <p>Para los datos de tu cuenta y los datos técnicos del servicio, el responsable es {CONTROLLER}.</p>
            <p>
              Si eres cliente, proveedor o empleado de una empresa que usa Bitácora y tienes preguntas sobre tus datos, puedes escribir a esa empresa o a nosotros: te
              ayudaremos a resolverlo.
            </p>
          </Section>

          <Section id="datos">
            <List>
              <li>
                <strong>Tu cuenta.</strong> Correo electrónico, contraseña, el nombre que muestras y tu rol en la organización. La contraseña se guarda de forma que nadie,
                ni nosotros, puede leerla.
              </li>
              <li>
                <strong>La información de la organización.</strong> Máquinas, categorías, contratos, políticas de cobro, cobros, pagos y gastos. Puede incluir datos de
                clientes y proveedores: nombre, teléfono de WhatsApp, correo, NIT o NRC, números de comprobante y notas.
              </li>
              <li>
                <strong>Los reportes de campo.</strong> Paros, lecturas de horómetro, cargas de combustible, servicios, reparaciones y reportes técnicos, con quién los hizo,
                la hora del teléfono y la hora en que llegaron. También las fotos del tablero y de los comprobantes, y el PIN de cada persona del patio, que se guarda de
                forma que no se puede leer.
              </li>
              <li>
                <strong>WhatsApp, si la organización lo activa.</strong> Los números de clientes y dueños, los mensajes que enviamos (confirmaciones de paros,
                recordatorios y resúmenes) y lo que nos respondan, incluidas notas y fotos.
              </li>
              <li>
                <strong>Datos técnicos.</strong> Dirección IP, tipo de navegador o dispositivo y registros del servidor.
              </li>
              <li>
                <strong>En la aplicación móvil.</strong> La cámara, para leer la etiqueta QR de cada máquina y tomar fotos del tablero y de los comprobantes, y tus fotos,
                solo cuando eliges adjuntar una. La cámara solo se usa cuando tú la abres.
              </li>
            </List>
            <p>No recopilamos tu ubicación ni tus contactos.</p>
          </Section>

          <Section id="usos">
            <List>
              <li>Prestar el servicio: mostrar la flota, calcular servicios y cobros, generar los PDF y las exportaciones.</li>
              <li>Enviar los mensajes de WhatsApp que la organización configura y los correos de la cuenta, como invitaciones y enlaces para crear tu contraseña.</li>
              <li>
                Mantener el servicio seguro: verificar quién reporta, limitar los intentos fallidos de PIN por etiqueta y por dirección IP, guardar el historial de cambios
                (quién, qué y cuándo) y prevenir abusos.
              </li>
              <li>Medir el uso de los asistentes de IA para aplicar los límites de cada plan.</li>
              <li>Responder cuando nos escribes.</li>
            </List>
            <p>
              Tratamos estos datos para cumplir el contrato de servicio con la organización, por nuestro interés legítimo en mantener el servicio seguro y, cuando la
              ley lo exige, con tu consentimiento. No usamos tus datos para publicidad, no los vendemos y no hacemos perfiles con fines comerciales.
            </p>
          </Section>

          <Section id="ia">
            <p>
              Bitácora incluye asistentes que leen fotos del tablero, interpretan reportes enviados por WhatsApp, revisan cobros antes de emitirlos y preparan borradores
              de mensajes. Solo funcionan si el dueño de la organización los activa.
            </p>
            <p>
              Cuando están activos, el texto y las fotos necesarios para cada tarea se envían a Anthropic, que provee el modelo Claude. Anthropic trata esa información
              para devolver una respuesta y, según sus términos comerciales, no la usa para entrenar sus modelos.
            </p>
            <p>
              Los cambios que proponen los asistentes sobre los registros quedan como borradores hasta que una persona de la organización los aprueba. El asistente de
              WhatsApp responde a cada cliente solo sobre su propia cuenta y pasa lo demás al dueño.
            </p>
          </Section>

          <Section id="proveedores">
            <p>Compartimos datos solo con los proveedores que necesitamos para prestar el servicio, que los tratan por encargo nuestro:</p>
            <List>
              <li>
                <strong>Supabase:</strong> base de datos, inicio de sesión y almacenamiento de fotos y archivos.
              </li>
              <li>
                <strong>Vercel:</strong> alojamiento de la aplicación web.
              </li>
              <li>
                <strong>Meta (WhatsApp Business Platform):</strong> envío y recepción de mensajes de WhatsApp, si la organización lo activa.
              </li>
              <li>
                <strong>Anthropic:</strong> asistentes de IA, si la organización los activa.
              </li>
            </List>
            <p>
              Dentro de una organización, lo que ve cada persona depende de su rol. Fuera de estos casos, solo revelaremos datos si la ley nos obliga o para proteger la
              seguridad del servicio y de quienes lo usan.
            </p>
          </Section>

          <Section id="transferencias">
            <p>
              Nuestros proveedores pueden guardar o tratar datos fuera de tu país, por ejemplo en Estados Unidos. Elegimos proveedores que aplican medidas de protección
              adecuadas y que están obligados por contrato a cuidar los datos.
            </p>
          </Section>

          <Section id="cookies">
            <p>
              Usamos solo cookies necesarias: las que mantienen tu sesión iniciada y recuerdan con qué organización trabajas. No usamos cookies de publicidad ni
              herramientas de analítica de terceros.
            </p>
            <p>
              La página que abre el código QR y la aplicación móvil guardan en el dispositivo los reportes pendientes, para funcionar sin señal. Cada reporte se borra
              del dispositivo una vez que llega a Bitácora. La aplicación móvil también guarda una copia de lo que consultas, para mostrarlo cuando no hay señal.
            </p>
          </Section>

          <Section id="conservacion">
            <p>
              Guardamos los datos mientras la organización tenga su cuenta activa. Algunos registros no se pueden cambiar una vez creados, como los cobros emitidos y el
              historial de cambios, porque sirven de respaldo contable y para resolver disputas.
            </p>
            <p>
              Cuando una organización cierra su cuenta, borramos o anonimizamos sus datos, salvo lo que debamos conservar por obligaciones legales, contables o fiscales,
              y solo por el tiempo que esas obligaciones exijan. Las copias de seguridad se eliminan en su ciclo normal de rotación.
            </p>
          </Section>

          <Section id="seguridad">
            <List>
              <li>Toda la información viaja cifrada (HTTPS).</li>
              <li>Cada organización está aislada en la base de datos: nadie de otra empresa puede ver su información.</li>
              <li>Los permisos dependen del rol. Por ejemplo, mecánicos y operadores no ven montos de dinero.</li>
              <li>Las contraseñas y los PIN se guardan de forma que no se pueden leer, y los intentos fallidos de PIN se limitan.</li>
              <li>Las fotos y los comprobantes están en almacenamiento privado y solo se abren, para miembros de la organización, con enlaces que caducan.</li>
              <li>Cada cambio queda en un historial: quién, qué y cuándo.</li>
            </List>
            <p>
              Ningún sistema es infalible. Si ocurre un incidente que afecte tus datos, te avisaremos, y avisaremos a las autoridades cuando corresponda.
            </p>
          </Section>

          <Section id="derechos">
            <p>
              Puedes pedir acceso a tus datos, corregirlos, borrarlos, oponerte a un tratamiento o recibir una copia en un formato que puedas llevar a otro servicio.
              Muchos de estos cambios los puedes hacer desde la aplicación, y las exportaciones en CSV te dan una copia de tus registros. Para lo demás, escríbenos a{" "}
              <Email />. Te responderemos lo antes posible y dentro del plazo que fije la ley.
            </p>
            <p>
              Si los datos los registró una empresa que usa Bitácora (por ejemplo, si eres su cliente), atenderemos tu solicitud junto con esa empresa. También puedes
              presentar un reclamo ante la autoridad de protección de datos de tu país.
            </p>
          </Section>

          <Section id="menores">
            <p>Bitácora es un servicio para empresas y no está dirigido a menores de 18 años. No recopilamos a sabiendas datos de menores.</p>
          </Section>

          <Section id="cambios">
            <p>
              Si cambiamos esta política, publicaremos la nueva versión en esta página con su fecha. Si el cambio es importante, te avisaremos en la aplicación o por
              correo antes de que aplique.
            </p>
          </Section>

          <Section id="contacto">
            <p>
              Para cualquier pregunta sobre privacidad o sobre tus datos, escríbenos a <Email />.
            </p>
          </Section>
        </div>

        <p className="mt-14">
          <Link href="/" className="inline-flex min-h-11 items-center rounded-xl text-sm font-semibold text-accent hover:underline">
            ← Volver al inicio
          </Link>
        </p>
      </main>
      <SiteFooter />
    </div>
  );
}
