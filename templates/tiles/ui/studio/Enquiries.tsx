import { Inbox } from "lucide-react";
import { useId } from "react";
import {
  leadTimeDays,
  piecesFor,
  piecesToMake,
  priceFor,
} from "../../domain/estimate.ts";
import {
  FINISH_NAMES,
  QUOTE_STATUS_NAMES,
  STAGE_NAMES,
} from "../../domain/labels.ts";
import { stageOf, type Faza } from "../../domain/stage.ts";
import type { Upit, Ponuda } from "../../projections/sales.ts";
import type { UvjetiPonude } from "../../events/schema.ts";
import { money } from "../../utils/format.ts";
import { Colours, Swatch } from "./Colours.tsx";
import { Badge } from "./components/ui/badge.tsx";
import { Button } from "./components/ui/button.tsx";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "./components/ui/card.tsx";
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "./components/ui/empty.tsx";
import { Field, FieldGroup, FieldLabel } from "./components/ui/field.tsx";
import { Input } from "./components/ui/input.tsx";
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from "./components/ui/item.tsx";
import { Textarea } from "./components/ui/textarea.tsx";
import { Fact, Facts } from "./Facts.tsx";
import { moment } from "./format.ts";
import { useCommands, useStore } from "./store.ts";

const STAGE_BADGES = {
  novo: "default",
  "u pripremi": "secondary",
  ponudeno: "outline",
  odbijeno: "destructive",
  "u izradi": "secondary",
  isporuceno: "ghost",
  otkazano: "destructive",
} as const satisfies Record<Faza, string>;

export function StageBadge({ stage }: { stage: Faza }) {
  return <Badge variant={STAGE_BADGES[stage]}>{STAGE_NAMES[stage]}</Badge>;
}

const SHOP_URL = "http://localhost:1236/";

export function Enquiries({ enquiryId }: { enquiryId?: string }) {
  const catalogue = useStore((state) => state.catalogue);
  const clients = useStore((state) => state.clients);
  const sales = useStore((state) => state.sales);
  const production = useStore((state) => state.production);
  const enquiries = Object.values(sales.upiti).reverse();
  return (
    <div className="grid items-start gap-6 lg:grid-cols-[18rem_1fr]">
      <ItemGroup className="gap-1">
        {enquiries.map((enquiry) => (
          <Item
            key={enquiry.upitId}
            size="sm"
            className="aria-[current=true]:bg-muted"
            render={
              <a
                href={`#/enquiries/${enquiry.upitId}`}
                aria-current={enquiry.upitId === enquiryId}
              />
            }
          >
            <ItemContent>
              <ItemTitle>{clients.klijenti[enquiry.klijentId]?.ime}</ItemTitle>
              <ItemDescription>
                {catalogue.plocice[enquiry.plocicaId]?.naziv},{" "}
                {enquiry.povrsinaM2} m²
              </ItemDescription>
              <StageBadge stage={stageOf(sales, production, enquiry)} />
            </ItemContent>
          </Item>
        ))}
        {enquiries.length === 0 && (
          <p className="text-muted-foreground">Još nema upita.</p>
        )}
      </ItemGroup>
      {enquiryId && sales.upiti[enquiryId] ? (
        <EnquiryDetail enquiry={sales.upiti[enquiryId]} />
      ) : (
        <Empty className="border border-dashed">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Inbox />
            </EmptyMedia>
            <EmptyTitle>Odaberite upit</EmptyTitle>
          </EmptyHeader>
        </Empty>
      )}
    </div>
  );
}

function EnquiryDetail({ enquiry }: { enquiry: Upit }) {
  const catalogue = useStore((state) => state.catalogue);
  const clients = useStore((state) => state.clients);
  const sales = useStore((state) => state.sales);
  const production = useStore((state) => state.production);
  const customer = clients.klijenti[enquiry.klijentId];
  const tile = catalogue.plocice[enquiry.plocicaId];
  const vrsta = tile && catalogue.vrste[tile.vrstaId];
  const quote = enquiry.ponudaId ? sales.ponude[enquiry.ponudaId] : undefined;
  if (!customer || !tile || !vrsta) {
    return null;
  }

  const pieces = piecesFor(enquiry.povrsinaM2, vrsta);
  const days = leadTimeDays(production, pieces);
  const suggested: UvjetiPonude = {
    komada: pieces,
    ukupno: priceFor(enquiry.povrsinaM2, tile, enquiry.boje.length),
    rokIzradeDana: days,
    poruka:
      `Poštovani,\n\n` +
      `hvala na upitu za pločice ${tile.naziv} u ${enquiry.boje.length === 1 ? "boji" : "bojama"} ${enquiry.boje.join(", ")}, ${FINISH_NAMES[enquiry.povrsina]}` +
      `${enquiry.posebnaBoja ? `, uz custom nijansu (${enquiry.posebnaBoja})` : ""}. ` +
      `Za ${enquiry.povrsinaM2} m² izradili bismo ${pieces} komada, što uključuje rezervu za rezanje i lom. ` +
      `${enquiry.adresa ? `Gotove pločice dostavljamo na adresu ${enquiry.adresa}.` : "Gotove pločice preuzimate u radioni u Samoboru."}\n\n` +
      `Ponudu prihvaćate na stranici u nastavku, nakon čega kreće izrada. ` +
      `Pločice bi bile gotove u roku od ${days} dana od potvrde.\n\n` +
      `Srdačan pozdrav,\nLorena i Mihael`,
  };

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">
            <a
              href={`#/clients/${customer.klijentId}`}
              className="hover:underline"
            >
              {customer.ime}
            </a>
          </CardTitle>
          <CardDescription>{customer.email}</CardDescription>
          <CardAction>
            <StageBadge stage={stageOf(sales, production, enquiry)} />
          </CardAction>
        </CardHeader>
        <CardContent>
          <Facts>
            <Fact label="Pločica">
              <span className="inline-flex items-center gap-1.5">
                <Swatch colour={tile.boja} />
                {tile.naziv}
              </span>
            </Fact>
            <Fact label="Boje">
              <Colours codes={enquiry.boje} />
              {enquiry.posebnaBoja &&
                ` + custom nijansa: ${enquiry.posebnaBoja}`}
            </Fact>
            <Fact label="Završna obrada">{FINISH_NAMES[enquiry.povrsina]}</Fact>
            {enquiry.slaganje && (
              <Fact label="Slaganje">{enquiry.slaganje}</Fact>
            )}
            <Fact label="Površina">{enquiry.povrsinaM2} m²</Fact>
            <Fact label="Isporuka">
              <span className="whitespace-pre-wrap">
                {enquiry.adresa ?? "Preuzimanje u radioni"}
              </span>
            </Fact>
            <Fact label="Zaprimljeno">{moment(enquiry.zaprimljen)}</Fact>
            {enquiry.poruka && (
              <Fact label="Poruka">
                <span className="whitespace-pre-wrap">{enquiry.poruka}</span>
              </Fact>
            )}
          </Facts>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Procjena</CardTitle>
        </CardHeader>
        <CardContent>
          <Facts>
            <Fact label="Komada za prodaju">{pieces}</Fact>
            <Fact label="Komada za izradu">
              {piecesToMake(production, pieces)}, uz trenutnu iskoristivost peći
            </Fact>
            <Fact label="Rok izrade">
              {suggested.rokIzradeDana} dana, prema redu izrade i dosadašnjim
              narudžbama
            </Fact>
            <Fact label="Okvirna cijena">{money(suggested.ukupno)}</Fact>
          </Facts>
        </CardContent>
      </Card>

      {quote === undefined && (
        <QuoteForm enquiryId={enquiry.upitId} terms={suggested} />
      )}
      {quote?.status === "nacrt" && <QuoteForm quote={quote} terms={quote} />}
      {quote && quote.status !== "nacrt" && <SentQuote quote={quote} />}
    </div>
  );
}

function QuoteForm({
  enquiryId,
  quote,
  terms,
}: {
  enquiryId?: string;
  quote?: Ponuda;
  terms: UvjetiPonude;
}) {
  const { SastaviPonudu, IzmijeniPonudu, PosaljiPonudu } = useCommands();
  const id = useId();
  return (
    <Card key={quote?.ponudaId ?? enquiryId}>
      <CardHeader>
        <CardTitle>{quote ? "Ponuda u pripremi" : "Ponuda"}</CardTitle>
      </CardHeader>
      <CardContent>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            const next: UvjetiPonude = {
              komada: Number(form.get("pieces")),
              ukupno: Number(form.get("total")),
              rokIzradeDana: Number(form.get("leadTimeDays")),
              poruka: form.get("message") as string,
            };
            if (quote) {
              IzmijeniPonudu({ ponudaId: quote.ponudaId, ...next });
            } else if (enquiryId) {
              SastaviPonudu({ upitId: enquiryId, ...next });
            }
          }}
        >
          <FieldGroup>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field>
                <FieldLabel htmlFor={`${id}-pieces`}>Komada</FieldLabel>
                <Input
                  id={`${id}-pieces`}
                  name="pieces"
                  type="number"
                  min="1"
                  defaultValue={terms.komada}
                  required
                />
              </Field>
              <Field>
                <FieldLabel htmlFor={`${id}-total`}>Ukupno €</FieldLabel>
                <Input
                  id={`${id}-total`}
                  name="total"
                  type="number"
                  min="0"
                  step="0.01"
                  defaultValue={terms.ukupno}
                  required
                />
              </Field>
              <Field>
                <FieldLabel htmlFor={`${id}-days`}>Rok izrade, dana</FieldLabel>
                <Input
                  id={`${id}-days`}
                  name="leadTimeDays"
                  type="number"
                  min="1"
                  defaultValue={terms.rokIzradeDana}
                  required
                />
              </Field>
            </div>
            <Field>
              <FieldLabel htmlFor={`${id}-message`}>E-mail klijentu</FieldLabel>
              <Textarea
                id={`${id}-message`}
                name="message"
                rows={9}
                defaultValue={terms.poruka}
                required
              />
            </Field>
            <Field orientation="horizontal">
              <Button type="submit" variant={quote ? "outline" : "default"}>
                {quote ? "Spremi izmjene" : "Spremi u pripremu"}
              </Button>
              {quote && (
                <Button
                  onClick={() => PosaljiPonudu({ ponudaId: quote.ponudaId })}
                >
                  Pošalji klijentu
                </Button>
              )}
            </Field>
          </FieldGroup>
        </form>
      </CardContent>
    </Card>
  );
}

function SentQuote({ quote }: { quote: Ponuda }) {
  const link = `${SHOP_URL}ponude/${quote.ponudaId}`;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Ponuda</CardTitle>
        <CardAction>
          <Badge
            variant={quote.status === "odbijena" ? "destructive" : "secondary"}
          >
            {QUOTE_STATUS_NAMES[quote.status]}
          </Badge>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <Facts>
          <Fact label="Komada">{quote.komada}</Fact>
          <Fact label="Ukupno">{money(quote.ukupno)}</Fact>
          <Fact label="Rok izrade">{quote.rokIzradeDana} dana</Fact>
          <Fact label="Poslano">{quote.poslana && moment(quote.poslana)}</Fact>
          <Fact label="Poveznica za klijenta">
            <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">
              {link}
            </code>
          </Fact>
          {quote.narudzbaId && (
            <Fact label="Narudžba">
              <a href="#/plan" className="underline-offset-4 hover:underline">
                U izradi
              </a>
            </Fact>
          )}
        </Facts>
        <p className="rounded-lg bg-muted/50 p-3 whitespace-pre-wrap">
          {quote.poruka}
        </p>
      </CardContent>
    </Card>
  );
}
