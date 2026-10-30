import { Inbox } from "lucide-react";
import { useId } from "react";
import { leadTimeDays, piecesFor, piecesToMake, priceFor } from "../../domain/estimate.ts";
import { FINISH_NAMES, QUOTE_STATUS_NAMES, STAGE_NAMES } from "../../domain/labels.ts";
import { stageOf, type Stage } from "../../domain/stage.ts";
import type { Enquiry, Quote } from "../../projections/sales.ts";
import type { QuoteTerms } from "../../events/schema.ts";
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
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from "./components/ui/empty.tsx";
import { Field, FieldGroup, FieldLabel } from "./components/ui/field.tsx";
import { Input } from "./components/ui/input.tsx";
import { Item, ItemContent, ItemDescription, ItemGroup, ItemTitle } from "./components/ui/item.tsx";
import { Textarea } from "./components/ui/textarea.tsx";
import { Fact, Facts } from "./Facts.tsx";
import { moment } from "./format.ts";
import { useCommands, useStore } from "./store.ts";

const STAGE_BADGES = {
  new: "default",
  drafting: "secondary",
  quoted: "outline",
  declined: "destructive",
  "in production": "secondary",
  shipped: "ghost",
} as const satisfies Record<Stage, string>;

export function StageBadge({ stage }: { stage: Stage }) {
  return <Badge variant={STAGE_BADGES[stage]}>{STAGE_NAMES[stage]}</Badge>;
}

const SHOP_URL = "http://localhost:1236/";

export function Enquiries({ enquiryId }: { enquiryId?: string }) {
  const catalogue = useStore((state) => state.catalogue);
  const clients = useStore((state) => state.clients);
  const sales = useStore((state) => state.sales);
  const production = useStore((state) => state.production);
  const enquiries = Object.values(sales.enquiries).reverse();
  return (
    <div className="grid items-start gap-6 lg:grid-cols-[18rem_1fr]">
      <ItemGroup className="gap-1">
        {enquiries.map((enquiry) => (
          <Item
            key={enquiry.enquiryId}
            size="sm"
            className="aria-[current=true]:bg-muted"
            render={
              <a
                href={`#/enquiries/${enquiry.enquiryId}`}
                aria-current={enquiry.enquiryId === enquiryId}
              />
            }
          >
            <ItemContent>
              <ItemTitle>{clients.customers[enquiry.customerId]?.name}</ItemTitle>
              <ItemDescription>
                {catalogue.tiles[enquiry.tileId]?.name}, {enquiry.areaSqm} m²
              </ItemDescription>
              <StageBadge stage={stageOf(sales, production, enquiry)} />
            </ItemContent>
          </Item>
        ))}
        {enquiries.length === 0 && <p className="text-muted-foreground">Još nema upita.</p>}
      </ItemGroup>
      {enquiryId && sales.enquiries[enquiryId] ? (
        <EnquiryDetail enquiry={sales.enquiries[enquiryId]} />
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

function EnquiryDetail({ enquiry }: { enquiry: Enquiry }) {
  const catalogue = useStore((state) => state.catalogue);
  const clients = useStore((state) => state.clients);
  const sales = useStore((state) => state.sales);
  const production = useStore((state) => state.production);
  const customer = clients.customers[enquiry.customerId];
  const tile = catalogue.tiles[enquiry.tileId];
  const quote = enquiry.quoteId ? sales.quotes[enquiry.quoteId] : undefined;
  if (!customer || !tile) return null;

  const pieces = piecesFor(enquiry.areaSqm, tile);
  const days = leadTimeDays(production, pieces);
  const suggested: QuoteTerms = {
    pieces,
    total: priceFor(enquiry.areaSqm, tile, enquiry.colours.length, enquiry.mesh),
    leadTimeDays: days,
    message:
      `Poštovani,\n\n` +
      `hvala na upitu za pločice ${tile.name} u ${enquiry.colours.length === 1 ? "boji" : "bojama"} ${enquiry.colours.join(", ")}, ${FINISH_NAMES[enquiry.finish]}` +
      `${enquiry.mesh ? ", zalijepljene na mrežice" : ""}` +
      `${enquiry.customColour ? `, uz custom nijansu (${enquiry.customColour})` : ""}. ` +
      `Za ${enquiry.areaSqm} m² izradili bismo ${pieces} komada, što uključuje rezervu za rezanje i lom. ` +
      `${enquiry.address ? `Gotove pločice dostavljamo na adresu ${enquiry.address}.` : "Gotove pločice preuzimate u radioni u Samoboru."}\n\n` +
      `Ponudu prihvaćate na stranici u nastavku, nakon čega kreće izrada. ` +
      `Pločice bi bile gotove u roku od ${days} dana od potvrde.\n\n` +
      `Srdačan pozdrav,\nLorena i Mihael`,
  };

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">
            <a href={`#/clients/${customer.customerId}`} className="hover:underline">
              {customer.name}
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
                <Swatch colour={tile.colour} />
                {tile.name}
              </span>
            </Fact>
            <Fact label="Boje">
              <Colours codes={enquiry.colours} />
              {enquiry.customColour && ` + custom nijansa: ${enquiry.customColour}`}
            </Fact>
            <Fact label="Završna obrada">
              {FINISH_NAMES[enquiry.finish]}
              {enquiry.mesh && ", na mrežici"}
            </Fact>
            {enquiry.layout && <Fact label="Slaganje">{enquiry.layout}</Fact>}
            <Fact label="Površina">{enquiry.areaSqm} m²</Fact>
            <Fact label="Isporuka">
              <span className="whitespace-pre-wrap">
                {enquiry.address ?? "Preuzimanje u radioni"}
              </span>
            </Fact>
            <Fact label="Zaprimljeno">{moment(enquiry.receivedAt)}</Fact>
            {enquiry.message && (
              <Fact label="Poruka">
                <span className="whitespace-pre-wrap">{enquiry.message}</span>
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
              {suggested.leadTimeDays} dana, prema redu izrade i dosadašnjim narudžbama
            </Fact>
            <Fact label="Okvirna cijena">{money(suggested.total)}</Fact>
          </Facts>
        </CardContent>
      </Card>

      {quote === undefined && <QuoteForm enquiryId={enquiry.enquiryId} terms={suggested} />}
      {quote?.status === "draft" && <QuoteForm quote={quote} terms={quote} />}
      {quote && quote.status !== "draft" && <SentQuote quote={quote} />}
    </div>
  );
}

function QuoteForm({
  enquiryId,
  quote,
  terms,
}: {
  enquiryId?: string;
  quote?: Quote;
  terms: QuoteTerms;
}) {
  const { DraftQuote, ReviseQuote, SendQuote } = useCommands();
  const id = useId();
  return (
    <Card key={quote?.quoteId ?? enquiryId}>
      <CardHeader>
        <CardTitle>{quote ? "Ponuda u pripremi" : "Ponuda"}</CardTitle>
      </CardHeader>
      <CardContent>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            const next: QuoteTerms = {
              pieces: Number(form.get("pieces")),
              total: Number(form.get("total")),
              leadTimeDays: Number(form.get("leadTimeDays")),
              message: form.get("message") as string,
            };
            if (quote) ReviseQuote({ quoteId: quote.quoteId, ...next });
            else if (enquiryId) DraftQuote({ enquiryId, ...next });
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
                  defaultValue={terms.pieces}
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
                  defaultValue={terms.total}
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
                  defaultValue={terms.leadTimeDays}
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
                defaultValue={terms.message}
                required
              />
            </Field>
            <Field orientation="horizontal">
              <Button type="submit" variant={quote ? "outline" : "default"}>
                {quote ? "Spremi izmjene" : "Spremi u pripremu"}
              </Button>
              {quote && (
                <Button onClick={() => SendQuote({ quoteId: quote.quoteId })}>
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

function SentQuote({ quote }: { quote: Quote }) {
  const link = `${SHOP_URL}ponude/${quote.quoteId}`;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Ponuda</CardTitle>
        <CardAction>
          <Badge variant={quote.status === "declined" ? "destructive" : "secondary"}>
            {QUOTE_STATUS_NAMES[quote.status]}
          </Badge>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <Facts>
          <Fact label="Komada">{quote.pieces}</Fact>
          <Fact label="Ukupno">{money(quote.total)}</Fact>
          <Fact label="Rok izrade">{quote.leadTimeDays} dana</Fact>
          <Fact label="Poslano">{quote.sentAt && moment(quote.sentAt)}</Fact>
          <Fact label="Poveznica za klijenta">
            <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{link}</code>
          </Fact>
          {quote.orderId && (
            <Fact label="Narudžba">
              <a href="#/production" className="underline-offset-4 hover:underline">
                U izradi
              </a>
            </Fact>
          )}
        </Facts>
        <p className="rounded-lg bg-muted/50 p-3 whitespace-pre-wrap">{quote.message}</p>
      </CardContent>
    </Card>
  );
}
