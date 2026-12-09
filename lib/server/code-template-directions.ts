import { randomInt } from 'node:crypto'

// Common meme structures adapted to original, simple geometry in the central
// illustration band. Keep the names out of the rendered image.
export const codeTemplateDirections = [
  {
    id: 'expectation-reality',
    name: 'Expectation vs. reality',
    prompt: 'An expressive two-panel stick-figure comic inspired by expectation-versus-reality memes. Put the same original character in two side-by-side situations: an ideal plan on the left and a comically disappointing outcome on the right. Show the contrast through faces, poses and topic-specific props, not explanatory paragraphs.',
  },
  {
    id: 'two-buttons',
    name: 'Two Buttons',
    prompt: 'An original dilemma scene inspired by Two Buttons. Draw an anxious, sweating character hovering over two oversized, equally tempting or contradictory buttons on a console. Tie the choices to the user topic using simple icons and, only if necessary, short one-to-three-word labels. The hesitation should be visually obvious.',
  },
  {
    id: 'distracted-choice',
    name: 'Distracted choice',
    prompt: 'An original temptation scene inspired by Distracted Boyfriend. Draw a simple character turning eagerly toward a shiny distraction while neglecting an annoyed responsibility beside them. Use clear gaze direction, contrasting poses and topic-specific props or icons so the three roles are readable without long labels.',
  },
  {
    id: 'this-is-fine',
    name: 'This Is Fine',
    prompt: 'An original denial-of-chaos scene inspired by This Is Fine. Draw a strangely calm character sipping a drink while their surroundings visibly collapse into topic-specific chaos. Contrast the relaxed face and posture with exaggerated warning symbols, broken props or stylized flames. Use an original character and setting.',
  },
  {
    id: 'expanding-brain',
    name: 'Expanding Brain',
    prompt: 'An original escalating-ideas diagram inspired by Expanding Brain. Arrange three stages side by side, from an ordinary solution to an overengineered idea to an absurdly cosmic conclusion about the user topic. Use heads with increasingly elaborate brain symbols and simple topic-specific props. Suggest glow with a few flat rays or circles; make the escalation visual and keep any labels very short.',
  },
  {
    id: 'domino-effect',
    name: 'Domino effect',
    prompt: 'An original disproportionate-consequences scene inspired by the Domino Effect meme. Show a tiny topic-specific action tipping a chain of four or five increasingly large dominoes toward a ridiculous oversized consequence. Make the size escalation and falling direction unmistakable; use icons or at most very short labels to connect the first action and final outcome to the user topic.',
  },
  {
    id: 'stonks-chart',
    name: 'Stonks / questionable success',
    prompt: 'An original absurd-success scene inspired by Stonks. Draw a proudly confident character beside a simple chart with a dramatically rising or falling arrow that represents a clearly questionable achievement related to the user topic. Contrast the triumphant pose with an obvious visual sign that the situation is actually going badly. Keep chart labels minimal and all chart marks inside the illustration band.',
  },
  {
    id: 'loading-error',
    name: 'Loading / error window',
    prompt: 'An original mock application window inspired by 99-percent loading bars and computer error memes. Show a nearly complete progress bar stalled by one absurd topic-specific obstacle, or a cheerful success indicator contradicted by an obvious failure. Add a tiny expressive character or cursor reacting to the problem. Use simple interface shapes and only a few short labels, never paragraphs or a full screenshot.',
  },
] as const

export function pickCodeTemplateDirections() {
  const firstIndex = randomInt(codeTemplateDirections.length)
  const remaining = codeTemplateDirections.filter((_, index) => index !== firstIndex)
  return [codeTemplateDirections[firstIndex], remaining[randomInt(remaining.length)]] as const
}
