// wrapped in an IIFE so its top-level names stay private: all content scripts
// share one scope, so bare top-level declarations across files would collide
export const api = (function () {
    //! Loan Controls
    // The three loan buttons in the Bank's minigame. Why taking them is worth doing
    // at all, and only immediately before an ascension, is in src/data/loans.js.
    //
    // Nothing else in Alakazam may call take(). A loan outside the pre-ascension
    // sequence is a straight loss: the boost is smaller than the penalty and the
    // penalty is the one that gets paid.

    const { simulateClick } = window.Alakazam.input
    const { LOANS, byId, buffPattern, interestPattern } = window.Alakazam.data.loans

    const BANK = 5

    //* offered
    // Whether a loan slot has been unlocked and can be taken right now.
    //
    // The game gates the buttons three ways and all three have to be checked. The
    // slot is hidden with an inline display:none below the office level that
    // unlocks it; the button carries `bankButtonOff` while that loan is already
    // running or still in its interest phase; and none of it exists at all until
    // the Bank's minigame has been unlocked with a sugar lump.
    //
    // Both marks are only kept up to date while the market is drawn. Otherwise the save
    // knows the office and the buffs say what is running. The office has to be checked:
    // a hidden slot still hands out its loan when it is clicked.
    function offered(id) {
        const loan = byId(id)
        if (!loan) return false
        const el = document.getElementById(loan.selector)
        if (!el) return false
        const { live, save, buffs } = window.Alakazam
        if (!live.minigameDrawn(BANK)) {
            const market = save.minigame('market')
            if (!market || market.officeLevel < loan.officeLevel) return false
            return ![buffPattern(id), interestPattern(id)].some(p => buffs.named(p).length > 0)
        }
        if (el.style && el.style.display === 'none') return false
        if (el.classList && el.classList.contains('bankButtonOff')) return false
        return true
    }

    function available() {
        return LOANS.filter(l => offered(l.id)).map(l => l.id)
    }

    //* take
    // Click one loan slot. Returns whether the click was issued, not whether the
    // loan was granted: the game decides that in its own handler, and the honest
    // confirmation is the buff appearing, which the caller watches for.
    function take(id, ctx = window.Alakazam.safety.context('ascend')) {
        if (!offered(id)) return false
        const loan = byId(id)
        const el = document.getElementById(loan.selector)
        ctx.input('simulateClick', el)
        return true
    }

    window.Alakazam = window.Alakazam || ({} as typeof window.Alakazam)
    window.Alakazam.act = window.Alakazam.act || ({} as typeof window.Alakazam.act)
    return { offered, available, take }
})()
window.Alakazam.act.loans = api
