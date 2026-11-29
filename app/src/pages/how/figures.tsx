/**
 * The How it works figures for Hooks. Each has a wide drawing (940 across) and a narrow one (300 across) for phones;
 * the kit in ../../explainer swaps them and draws them in.
 */
import { Box, Check, Cross, Fd, Ln, Pulse, Svg, T, Zone, type Pt } from '../../explainer'

/** Fig. 1: one order, start to finish, in one transaction. */
export function orderTrip() {
  const key: Pt[] = [
    [128, 158],
    [176, 158],
    [308, 158],
    [534, 158],
    [654, 158],
    [852, 158],
  ]
  const wide = (
    <Svg kind="w" w={940} h={350} title="An order runs through the gateway, every rule before it, RISEx, then every rule again, in one transaction">
      <Zone x={156} y={16} w={782} h={282} t="One transaction" d={0} />
      <Box x={0} y={135} w={128} h={46} t="Owner" actor d={80} />
      <Ln pts={[key[0], key[1]]} cls="key" d={260} />
      <Box x={176} y={124} w={132} h={68} t="Hook gateway" s="checks who asks" cls="key" d={340} />
      <Ln pts={[key[2], [336, 158]]} cls="key" d={520} />
      <Zone x={336} y={50} w={170} h={234} t="Before the order" cls="hot" d={560} />
      <Box x={350} y={84} w={142} h={52} t="Size cap" s="order ≤ cap" cls="row" d={640} />
      <Box x={350} y={144} w={142} h={52} t="Daily loss" s="loss < limit" cls="row" d={700} />
      <Box x={350} y={204} w={142} h={52} t="Delegate" s="caller allowed" cls="row" d={760} />
      <Ln pts={[[506, 158], key[3]]} cls="key" d={900} />
      <Box x={534} y={124} w={120} h={68} t="RISEx" s="fills the order" cls="key" d={980} />
      <Ln pts={[key[4], [682, 158]]} cls="key" d={1140} />
      <Zone x={682} y={50} w={150} h={234} t="After the fill" cls="after" d={1180} />
      <Box x={694} y={84} w={126} h={52} t="Size cap" s="leverage ≤ max" cls="row" d={1260} />
      <Box x={694} y={144} w={126} h={52} t="Daily loss" s="loss < limit" cls="row" d={1320} />
      <Box x={694} y={204} w={126} h={52} t="Delegate" s="no check" cls="row" d={1380} />
      <Ln pts={[[832, 158], key[5]]} cls="key" d={1500} />
      <Box x={852} y={135} w={80} h={46} t="Filled" cls="chk" d={1580} />
      <Pulse pts={key} d={1700} />
      <Ln
        pts={[
          [757, 284],
          [757, 322],
          [64, 322],
          [64, 182],
        ]}
        cls="bad dash"
        d={1900}
        lbl={[[410, 340, 'A refusal anywhere reverts the whole transaction: no fill, nothing changes', 'middle', 'bad']]}
      />
    </Svg>
  )
  const narrow = (
    <Svg kind="n" w={300} h={690} title="An order runs through the gateway, every rule before it, RISEx, then every rule again, in one transaction">
      <Box x={90} y={8} w={120} h={42} t="Owner" actor d={60} />
      <Ln
        pts={[
          [150, 50],
          [150, 74],
        ]}
        cls="key"
        d={200}
      />
      <Box x={60} y={74} w={180} h={56} t="Hook gateway" s="checks who asks" cls="key" d={260} />
      <Ln
        pts={[
          [150, 130],
          [150, 154],
        ]}
        cls="key"
        d={400}
      />
      <Zone x={20} y={154} w={260} h={154} t="Before the order" cls="hot" d={440} />
      <Box x={36} y={192} w={228} h={32} t="Size cap" cls="row" d={520} />
      <Box x={36} y={230} w={228} h={32} t="Daily loss" cls="row" d={570} />
      <Box x={36} y={268} w={228} h={32} t="Delegate" cls="row" d={620} />
      <Ln
        pts={[
          [150, 308],
          [150, 332],
        ]}
        cls="key"
        d={740}
      />
      <Box x={60} y={332} w={180} h={56} t="RISEx" s="fills the order" cls="key" d={800} />
      <Ln
        pts={[
          [150, 388],
          [150, 412],
        ]}
        cls="key"
        d={940}
      />
      <Zone x={20} y={412} w={260} h={154} t="After the fill" cls="after" d={980} />
      <Box x={36} y={450} w={228} h={32} t="Size cap: leverage" cls="row" d={1060} />
      <Box x={36} y={488} w={228} h={32} t="Daily loss" cls="row" d={1110} />
      <Box x={36} y={526} w={228} h={32} t="Delegate: no check" cls="row" d={1160} />
      <Ln
        pts={[
          [150, 566],
          [150, 590],
        ]}
        cls="key"
        d={1280}
      />
      <Box x={90} y={590} w={120} h={42} t="Filled" cls="chk" d={1340} />
      <Ln
        pts={[
          [20, 490],
          [8, 490],
          [8, 29],
          [90, 29],
        ]}
        cls="bad dash"
        d={1500}
      />
      <Fd d={1600}>
        <T x={150} y={662} a="middle" cls="lbl bad">
          A refusal anywhere reverts it all
        </T>
        <T x={150} y={682} a="middle" cls="lbl soft">
          No fill, nothing changes
        </T>
      </Fd>
    </Svg>
  )
  return { wide, narrow }
}

/** Fig. 2: orders that add risk ask the rules; reduce-only orders and cancels do not. */
export function closePath() {
  const wide = (
    <Svg kind="w" w={940} h={300} title="Orders that add risk pass the rules; reduce-only orders and cancels skip them">
      <Box x={0} y={112} w={116} h={46} t="Owner" actor d={60} />
      <Ln
        pts={[
          [116, 135],
          [156, 135],
        ]}
        d={200}
      />
      <Box x={156} y={102} w={150} h={66} t="Hook gateway" s="sorts the order" d={260} />
      <Ln
        pts={[
          [306, 120],
          [340, 120],
          [340, 54],
          [392, 54],
        ]}
        d={420}
        lbl={[[350, 100, 'adds risk', 'start', 'soft']]}
      />
      <Box x={392} y={22} w={210} h={64} t="Your rules" s="may refuse" cls="row" d={520} />
      <Ln
        pts={[
          [602, 54],
          [660, 54],
          [660, 120],
          [712, 120],
        ]}
        d={640}
      />
      <Ln
        pts={[
          [306, 150],
          [340, 150],
          [340, 262],
          [660, 262],
          [660, 150],
          [712, 150],
        ]}
        cls="key"
        d={820}
        lbl={[[500, 286, 'reduce-only orders and cancels', 'middle', 'k']]}
      />
      <Box x={392} y={180} w={210} h={60} t="Your rules" s="not called" cls="dead" d={900} />
      <Box x={712} y={102} w={130} h={66} t="RISEx" s="order placed" cls="key" d={1060} />
      <Fd d={1240}>
        <Check x={716} y={196} />
        <T x={734} y={196} cls="lbl soft">
          closes: position must not grow
        </T>
      </Fd>
      <Pulse
        pts={[
          [306, 150],
          [340, 150],
          [340, 262],
          [660, 262],
          [660, 150],
          [712, 150],
        ]}
        d={1300}
      />
    </Svg>
  )
  const narrow = (
    <Svg kind="n" w={300} h={420} title="Orders that add risk pass the rules; reduce-only orders and cancels skip them">
      <Box x={90} y={8} w={120} h={42} t="Owner" actor d={60} />
      <Ln
        pts={[
          [150, 50],
          [150, 72],
        ]}
        d={180}
      />
      <Box x={60} y={72} w={180} h={54} t="Hook gateway" s="sorts the order" d={240} />
      <Ln
        pts={[
          [110, 126],
          [110, 148],
          [75, 148],
          [75, 186],
        ]}
        d={380}
      />
      <Ln
        pts={[
          [190, 126],
          [190, 148],
          [225, 148],
          [225, 314],
        ]}
        cls="key"
        d={520}
      />
      <T x={75} y={176} a="middle" cls="lbl soft">
        adds risk
      </T>
      <T x={225} y={176} a="middle" cls="lbl k">
        closes
      </T>
      <Box x={10} y={186} w={130} h={62} t="Your rules" s="may refuse" cls="row" d={600} />
      <Box x={160} y={186} w={130} h={62} t="Your rules" s="not called" cls="dead" d={660} />
      <Ln
        pts={[
          [75, 248],
          [75, 314],
        ]}
        d={760}
      />
      <Box x={40} y={314} w={220} h={54} t="RISEx" s="order placed" cls="key" d={880} />
      <Fd d={1040}>
        <T x={150} y={396} a="middle" cls="lbl soft">
          Closes: the position must not grow
        </T>
        <T x={150} y={414} a="middle" cls="lbl soft">
          Cancels call no rule either
        </T>
      </Fd>
    </Svg>
  )
  return { wide, narrow }
}

/** The hero drawing: an order, the rules before it, RISEx, the rules after it. Small, one drawing at every width. */
export function heroTrip(refused = false) {
  return (
    <Svg kind="w" w={520} h={250} title="Every order passes your rules before it is placed and again after it fills, in one transaction">
      <Zone x={4} y={4} w={512} h={206} t="One transaction" d={0} />
      <Box x={22} y={96} w={96} h={48} t="Order" s="long 0.1 ETH" d={80} />
      <Ln
        pts={[
          [118, 120],
          [146, 120],
        ]}
        cls="key"
        d={240}
      />
      <Box x={146} y={52} w={118} h={36} t="Size cap" cls="row" d={300} />
      <Box x={146} y={102} w={118} h={36} t="Daily loss" cls="row" d={360} />
      <Box x={146} y={152} w={118} h={36} t="Delegate" cls="row" d={420} />
      <Fd d={600}>
        {refused ? <Cross x={248} y={74} /> : <Check x={246} y={74} />}
        <Check x={246} y={124} />
        <Check x={246} y={174} />
      </Fd>
      <Ln
        pts={[
          [264, 120],
          [288, 120],
        ]}
        cls={refused ? 'dash' : 'key'}
        d={700}
      />
      <Box x={288} y={96} w={84} h={48} t="RISEx" cls={refused ? 'dead' : 'key'} d={760} />
      <Ln
        pts={[
          [372, 120],
          [396, 120],
        ]}
        cls={refused ? 'dash' : 'key'}
        d={900}
      />
      <Box x={396} y={72} w={104} h={96} t="After" s="leverage" s2="daily loss" cls={refused ? 'dead' : 'row'} d={960} />
      <Fd d={1100}>
        <T x={260} y={236} a="middle" cls={refused ? 'lbl bad' : 'lbl soft'}>
          {refused ? 'Refused: the whole order reverts, nothing reaches RISEx' : 'Any refusal, before or after, reverts the whole order'}
        </T>
      </Fd>
    </Svg>
  )
}
